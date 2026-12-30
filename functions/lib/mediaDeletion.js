"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.storageObjectPath = storageObjectPath;
exports.referencesDeletedMedia = referencesDeletedMedia;
exports.releaseMemoryFile = releaseMemoryFile;
exports.releaseAvatarUploads = releaseAvatarUploads;
exports.releasePrivateRecording = releasePrivateRecording;
exports.cleanupMediaReplacement = cleanupMediaReplacement;
exports.reconcileMediaEdits = reconcileMediaEdits;
exports.cleanupDeletedMedia = cleanupDeletedMedia;
exports.cleanupDeletedAsset = cleanupDeletedAsset;
exports.cleanupDeletedObject = cleanupDeletedObject;
exports.cleanupRevisionJob = cleanupRevisionJob;
exports.uploadSource = uploadSource;
exports.cleanupCancelledGalleryUpload = cleanupCancelledGalleryUpload;
exports.verifyPendingTrack = verifyPendingTrack;
exports.resolveAbandonedGalleryUpload = resolveAbandonedGalleryUpload;
exports.reconcileGalleryUploads = reconcileGalleryUploads;
const firestore_1 = require("firebase-admin/firestore");
const mediaFileRelease_1 = require("./mediaFileRelease");
const mediaPricing_1 = require("./mediaPricing");
const trackDuration_1 = require("./trackDuration");
const https_1 = require("firebase-functions/v2/https");
const types = {
    images: 'image', videos: 'video', documents: 'document', audios: 'audio',
};
const mediaCollections = [...Object.keys(types), 'media', 'voiceClone'];
function storageObjectPath(raw, bucket) {
    if (typeof raw !== 'string')
        return null;
    try {
        const url = new URL(raw);
        // Resolve only the generated thumbnail itself for purchase copies and cleanup.
        const host = /^us-central1-(hauau-dev|hauau-prod)\.cloudfunctions\.net$/.exec(url.hostname);
        if (host && url.protocol === 'https:' && url.pathname === '/imageThumbnail' &&
            (bucket === host[1] + '.firebasestorage.app' || bucket === host[1] + '.appspot.com')) {
            const a = url.searchParams.get('avatar'), id = url.searchParams.get('image'), file = url.searchParams.get('file');
            if (a && id && ![a, id].some(s => s.includes('/') || s === '.' || s === '..') &&
                file && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(file))
                return `avatars/${a}/images/thumbs/${id}_${file}.jpg`;
            return null;
        }
        if (url.protocol === 'gs:' && url.host === bucket)
            return decodeURIComponent(url.pathname.slice(1));
        const prefix = `/v0/b/${bucket}/o/`;
        const emulator = url.protocol === 'http:' && url.host === process.env.FIREBASE_STORAGE_EMULATOR_HOST
            && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
        if ((url.hostname === 'firebasestorage.googleapis.com' || emulator) && url.pathname.startsWith(prefix)) {
            return decodeURIComponent(url.pathname.slice(prefix.length));
        }
        if (url.hostname === 'storage.googleapis.com' && url.pathname.startsWith(`/${bucket}/`)) {
            return decodeURIComponent(url.pathname.slice(bucket.length + 2));
        }
        if (url.hostname === `${bucket}.storage.googleapis.com` && url.protocol === 'https:') {
            return decodeURIComponent(url.pathname.slice(1));
        }
    }
    catch (_a) { }
    return null;
}
function ids(owner) {
    return [...new Set([owner.docId, owner.data.id].filter((id) => typeof id === 'string' && id.length > 0 && !id.includes('/')))];
}
function referencesDeletedMedia(link, fallbackId, removed, remaining) {
    const type = link.type || link.mediaType;
    if (type && type !== removed.type)
        return false;
    if (link.mediaDocumentId) {
        return link.mediaDocumentId === removed.docId && !remaining.some(other => (!type || !other.type || other.type === type) && other.docId === removed.docId);
    }
    const id = link.mediaId || fallbackId;
    return !!id && ids(removed).includes(id) && !remaining.some(other => (!type || !other.type || other.type === type) && ids(other).includes(id));
}
const sourceFields = ['url', 'trimSourceUrl', 'trimOriginalUrl', 'cropSourceUrl', 'cropOriginalUrl'];
function sourcePaths(data, bucket) {
    const paths = sourceFields.map(field => storageObjectPath(data[field], bucket));
    if (typeof data.storagePath === 'string')
        paths.push(storageObjectPath(data.storagePath, bucket) || data.storagePath);
    return paths.filter((path) => !!path);
}
function ownedPaths(data, bucket, includeHistory = true) {
    const urls = [data.thumbUrl];
    if (Array.isArray(data.coverImages)) {
        for (const cover of data.coverImages)
            urls.push(cover === null || cover === void 0 ? void 0 : cover.url, cover === null || cover === void 0 ? void 0 : cover.thumbUrl);
    }
    // The trim/crop history identifies prior sales and edits. The editor reads
    // the current url and storagePath, never the bytes behind those identifiers.
    const source = includeHistory ? data : { url: data.url, storagePath: data.storagePath };
    return [...sourcePaths(source, bucket), ...urls.map(url => storageObjectPath(url, bucket)).filter((p) => !!p)];
}
async function inventory(avatar, tx) {
    const collections = await Promise.all(mediaCollections.map(name => tx.get(avatar.collection(name)
        .select('id', 'type', 'storagePath', ...sourceFields, 'thumbUrl', 'coverImages'))));
    return collections.flatMap((rows, i) => rows.docs.map(row => ({
        docId: row.id, type: types[mediaCollections[i]] || row.get('type'), data: row.data(),
    })));
}
function sourceBasename(path) {
    var _a;
    return (_a = path === null || path === void 0 ? void 0 : path.split('/').pop()) === null || _a === void 0 ? void 0 : _a.replace(/\.[^.]+$/, '');
}
function profilePaths(profile, bucket) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
    const urls = [profile.avatarImageUrl, (_a = profile.training) === null || _a === void 0 ? void 0 : _a.heroImageUrl, (_b = profile.training) === null || _b === void 0 ? void 0 : _b.heroVideoUrl, (_d = (_c = profile.training) === null || _c === void 0 ? void 0 : _c.voice) === null || _d === void 0 ? void 0 : _d.activeUrl, (_f = (_e = profile.dynamics) === null || _e === void 0 ? void 0 : _e.basic) === null || _f === void 0 ? void 0 : _f.video_url, (_h = (_g = profile.dynamics) === null || _g === void 0 ? void 0 : _g.basic) === null || _h === void 0 ? void 0 : _h.idleVideoUrl];
    for (const list of [profile.imageUrls, profile.videoUrls, profile.audioUrls, profile.textFileUrls, (_k = (_j = profile.training) === null || _j === void 0 ? void 0 : _j.voice) === null || _k === void 0 ? void 0 : _k.candidates]) {
        if (Array.isArray(list))
            urls.push(...list);
    }
    return urls.map(url => storageObjectPath(url, bucket)).filter((p) => !!p);
}
async function fileReferences(avatar, bucket, tx, includeHistory = true, removingText = false) {
    var _a;
    const [owners, profile, playlists] = await Promise.all([
        inventory(avatar, tx), tx.get(avatar),
        tx.get(avatar.collection('playlists').select('coverImageUrl', 'coverThumbUrl')),
    ]);
    const data = (_a = profile.data()) !== null && _a !== void 0 ? _a : {};
    const paths = new Set(profilePaths(removingText ? { ...data, textFileUrls: [] } : data, bucket));
    for (const owner of owners) {
        for (const path of ownedPaths(owner.data, bucket, includeHistory))
            paths.add(path);
    }
    for (const playlist of playlists.docs) {
        for (const field of ['coverImageUrl', 'coverThumbUrl']) {
            const path = storageObjectPath(playlist.get(field), bucket);
            if (path)
                paths.add(path);
        }
    }
    return { owners, paths, profile };
}
// Older purchases can rely on the seller's bytes before the buyer opens
// the library for the first time. The existing group index scopes the check
// to this avatar. Never infer a completed delivery from an editable Moment.
async function historicalPurchases(avatar, bucket, sources, tx) {
    var _a;
    const found = new Set();
    const query = avatar.firestore.collectionGroup('purchased_media').where('avatarId', '==', avatar.id)
        .select('mediaUrl', 'originalUrl', 'delivery.mediaUrl', 'thumbUrl', 'delivery.thumbUrl', 'cartOrder', 'deliveryEvidenceVersion')
        .orderBy(firestore_1.FieldPath.documentId()).limit(75);
    let page = await tx.get(query);
    for (;;) {
        for (const receipt of page.docs) {
            if (((_a = receipt.ref.parent.parent) === null || _a === void 0 ? void 0 : _a.parent.path) !== 'users')
                continue;
            // Delivery can fall back to the seller's poster even after a successful
            // copy of the buyer's original.
            const source = receipt.get('cartOrder') || receipt.get('deliveryEvidenceVersion') === 1
                ? null : receipt.get('delivery.mediaUrl') || receipt.get('mediaUrl') || receipt.get('originalUrl');
            for (const url of [source, receipt.get('thumbUrl'), receipt.get('delivery.thumbUrl')]) {
                const path = storageObjectPath(url, bucket);
                if (path && sources.has(path))
                    found.add(path);
            }
            if (found.size === sources.size)
                return found;
        }
        if (page.size < 75)
            return found;
        page = await tx.get(query.startAfter(page.docs[page.size - 1]));
    }
}
// Only the selected profile's text link is being removed. Another avatar,
// a legacy mirror, a gallery entry or a purchase may still need the bytes.
async function releaseMemoryFile(avatar, uid, bucket, path, metadata, source, epoch) {
    const db = avatar.firestore;
    const available = () => db.runTransaction(async (tx) => {
        const keep = new Set();
        const [current, marker] = await tx.getAll(avatar, source);
        if (current.get('userId') !== uid || !marker.get('revoked') || marker.get('removalEpoch') !== epoch)
            return keep;
        if (!(await tx.get(db.collection('mediaLibraryDeliveries').where('path', '==', path).limit(1))).empty)
            return keep;
        const [owned, legacy] = await Promise.all([
            tx.get(avatar.parent.where('userId', '==', uid).select('textFileUrls')),
            tx.get(db.collection('users').doc(uid).collection('avatars').select('textFileUrls')),
        ]);
        const profiles = [...owned.docs, ...legacy.docs];
        if (profiles.some(other => other.ref.path !== avatar.path && profilePaths(other.data(), bucket.name).includes(path)))
            return keep;
        const candidate = new Set([path]);
        for (const other of profiles) {
            const currentProfile = other.ref.path === avatar.path;
            const refs = await fileReferences(other.ref, bucket.name, tx, true, currentProfile);
            if (refs.paths.has(path) || (await historicalPurchases(other.ref, bucket.name, candidate, tx)).has(path))
                return keep;
        }
        return candidate;
    }, { readOnly: true });
    const tags = metadata === null || metadata === void 0 ? void 0 : metadata.metadata;
    const owned = (!(tags === null || tags === void 0 ? void 0 : tags.storageOwner) || tags.storageOwner === uid) && (!(tags === null || tags === void 0 ? void 0 : tags.ownerUid) || tags.ownerUid === uid) &&
        (!(tags === null || tags === void 0 ? void 0 : tags.avatarId) || tags.avatarId === avatar.id);
    await (0, mediaFileRelease_1.releaseMediaFiles)(bucket, [source.path, 'text'], owned && metadata ? [{ name: path, metadata }] : [], available, undefined, avatar, path.startsWith('users/') ? uid : undefined);
}
// The avatar-upload form stores its files in the account prefix before the
// avatar exists. Never sweep that prefix for an individual avatar deletion.
async function releaseAvatarUploads(avatar, bucket) {
    var _a;
    const uid = avatar.get('userId'), prefix = 'users/' + uid + '/uploads/';
    const paths = new Set(profilePaths(avatar.data(), bucket.name).filter(name => name.startsWith(prefix) && /^(images|videos|texts|audio)\/[^/]+$/.test(name.slice(prefix.length))));
    if (!paths.size)
        return;
    const cutoff = (_a = avatar.get('uploadCutoff')) !== null && _a !== void 0 ? _a : avatar.updateTime;
    const versions = [];
    for (const name of paths) {
        try {
            const [metadata] = await bucket.file(name).getMetadata();
            if (!metadata.generation || !(Date.parse(metadata.timeCreated || '') <= cutoff.toMillis()))
                continue;
            const tags = metadata.metadata;
            if ((tags === null || tags === void 0 ? void 0 : tags.storageOwner) && tags.storageOwner !== uid || (tags === null || tags === void 0 ? void 0 : tags.ownerUid) && tags.ownerUid !== uid ||
                (tags === null || tags === void 0 ? void 0 : tags.avatarId) && tags.avatarId !== avatar.id)
                continue;
            versions.push({ name, metadata });
        }
        catch (error) {
            if (Number(error.code) !== 404)
                throw error;
        }
    }
    const db = avatar.ref.firestore;
    const available = (names) => db.runTransaction(async (tx) => {
        const candidates = new Set(names);
        for (const name of candidates) {
            if (!(await tx.get(db.collection('mediaLibraryDeliveries').where('path', '==', name).limit(1))).empty)
                candidates.delete(name);
        }
        if (!candidates.size)
            return candidates;
        const [siblings, legacy] = await Promise.all([
            tx.get(avatar.ref.parent.where('userId', '==', uid).select()),
            tx.get(db.collection('users').doc(uid).collection('avatars').where('userId', '==', uid).select()),
        ]);
        for (const row of [...siblings.docs, ...legacy.docs]) {
            if (row.id === avatar.id)
                continue;
            const references = await fileReferences(row.ref, bucket.name, tx);
            for (const path of references.paths)
                candidates.delete(path);
            if (!candidates.size)
                break;
            for (const path of await historicalPurchases(row.ref, bucket.name, candidates, tx))
                candidates.delete(path);
            if (!candidates.size)
                break;
        }
        return candidates;
    }, { readOnly: true });
    await (0, mediaFileRelease_1.releaseMediaFiles)(bucket, [avatar.ref.path, 'profileUploads', uid], versions, available, undefined, avatar.ref, uid);
}
// A profile-only recording can share an old path with other media. Recheck
// references around the version-specific release, including on redelivery.
async function releasePrivateRecording(job, bucket, backupsOnly = false) {
    var _a, _b;
    const avatar = job.ref.parent.parent, uid = job.get('ownerUid');
    const name = job.get('path'), generation = job.get('generation');
    const upload = job.get('answerUpload');
    const legacy = name.startsWith('users/' + uid + '/uploads/audio/');
    const available = () => avatar.firestore.runTransaction(async (tx) => {
        const current = await tx.get(avatar);
        if (upload) {
            if (current.get('userId') !== uid)
                return new Set([name]);
            if (!(await tx.get(avatar.collection('preparedAudio').where('path', '==', name).limit(1))).empty)
                return new Set();
        }
        // Account erasure may have removed the avatar during release. Its absence
        // is not a new reference that should restore already deleted bytes.
        if (current.exists && current.get('userId') !== uid)
            return new Set();
        const { paths } = await fileReferences(avatar, bucket.name, tx);
        if (paths.has(name))
            return new Set();
        if (legacy) {
            const others = await tx.get(avatar.parent.where('userId', '==', uid)
                .select('audioUrls', 'training.voice.candidates', 'training.voice.activeUrl'));
            if (others.docs.some(row => profilePaths(row.data(), bucket.name).includes(name)))
                return new Set();
        }
        const deliveries = await tx.get(avatar.firestore.collection('mediaLibraryDeliveries').where('path', '==', name).limit(1));
        if (!deliveries.empty || (await historicalPurchases(avatar, bucket.name, new Set([name]), tx)).has(name))
            return new Set();
        return new Set([name]);
    }, { readOnly: true });
    const versions = [];
    if (!backupsOnly && ((_a = (await job.ref.get()).createTime) === null || _a === void 0 ? void 0 : _a.isEqual(job.createTime))) {
        try {
            const [metadata] = await bucket.file(name).getMetadata();
            if (String(metadata.generation) === generation && !((_b = metadata.metadata) === null || _b === void 0 ? void 0 : _b.mediaId))
                versions.push({ name, metadata });
        }
        catch (error) {
            if (Number(error.code) !== 404)
                throw error;
        }
    }
    // The generation is pinned *after* creation for refunds. The original event
    // carries the upload nonce even if avatar erasure has since removed the job.
    if (upload && generation) {
        await (0, mediaFileRelease_1.releaseMediaFiles)(bucket, [job.ref.path, generation], [], available, undefined, avatar);
    }
    const key = upload ? [job.ref.path, 'refund', upload] : [job.ref.path, generation];
    await (0, mediaFileRelease_1.releaseMediaFiles)(bucket, key, versions, available, undefined, avatar, legacy ? uid : undefined);
}
async function cleanupFiles(avatar, bucket, removed, cutoff, deletedDocument) {
    var _a, _b, _c;
    const folder = removed.type === 'audio' ? 'audio' : `${removed.type}s`;
    const directory = `avatars/${avatar.id}/${folder}/`;
    const thumbDir = directory + 'thumbs/';
    const urlPath = storageObjectPath(removed.data.url, bucket.name);
    const relative = (urlPath === null || urlPath === void 0 ? void 0 : urlPath.startsWith(directory)) ? urlPath.slice(directory.length) : '';
    const videoRevision = removed.type === 'video' && /^revisions\/[A-Za-z0-9]{20}\/\d+_trimmed\.mp4$/.test(relative);
    const original = relative && (!relative.includes('/') || videoRevision) ? urlPath : null;
    const base = sourceBasename(original);
    const aliases = new Set([...ids(removed), ...(base ? [base] : [])]);
    if (removed.type === 'audio' && base) {
        const stamp = (_a = /^(\d+)_/.exec(base)) === null || _a === void 0 ? void 0 : _a[1];
        if (stamp)
            aliases.add(stamp);
    }
    // Only these names can belong to the deleted medium. A name inferred from a
    // legacy alias still needs a current ownership check before release.
    const files = new Set();
    const privateCovers = `${directory}${removed.docId}/coverImages/revisions/`;
    if (deletedDocument && removed.type === 'audio') {
        const [revisions] = await bucket.getFiles({ prefix: privateCovers });
        for (const item of revisions) {
            if (/^[A-Za-z0-9]{20}\/(?:image|thumb)[1-5]\.jpg$/.test(item.name.slice(privateCovers.length)))
                files.add(item.name);
        }
    }
    const explicitThumb = storageObjectPath(removed.data.thumbUrl, bucket.name);
    if (explicitThumb === null || explicitThumb === void 0 ? void 0 : explicitThumb.startsWith(thumbDir))
        files.add(explicitThumb);
    for (const id of aliases) {
        if (removed.type === 'audio') {
            files.add(`${thumbDir}${id}.png`);
            const covers = `${directory}${id}/coverImages/`;
            const [items] = await bucket.getFiles({ prefix: covers });
            for (const f of items)
                if (/^(?:image[1-5]|thumbs\/thumb[1-5])\.jpg$/.test(f.name.slice(covers.length)))
                    files.add(f.name);
        }
        else {
            const prefix = `${thumbDir}${id}_`;
            const [items] = await bucket.getFiles({ prefix });
            const generated = /^(?:\d+(?:_[a-z0-9]*)?|[a-z0-9]{20}|(?:custom_)?[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.(?:jpe?g|png|webp)$/i;
            for (const f of items)
                if (generated.test(f.name.slice(prefix.length)))
                    files.add(f.name);
        }
    }
    // A conflicting legacy storagePath cannot prove which object the record owned.
    const stored = removed.data.storagePath;
    const older = new Map();
    const uid = removed.data.rightsUid;
    if (deletedDocument && original && (!stored || (storageObjectPath(stored, bucket.name) || stored) === original)) {
        files.add(original);
        // A clip may have been cut several times. Only accept this document's
        // declarations and verify the corresponding object markers below.
        if (videoRevision && deletedDocument.createTime && typeof uid === 'string' && uid && !uid.includes('/') &&
            (await avatar.get()).get('userId') === uid) {
            const initial = storageObjectPath(removed.data.trimOriginalUrl, bucket.name);
            const query = avatar.firestore.collection('users').doc(uid).collection('mediaDeclarations')
                .where('target', '==', deletedDocument.ref.path)
                .select('source', 'rightsUid', 'rightsReceipt', 'accepted', 'url', 'checksum').orderBy(firestore_1.FieldPath.documentId()).limit(75);
            let page = await query.get();
            while (!page.empty) {
                for (const proof of page.docs) {
                    const path = proof.get('source');
                    const published = proof.createTime.toMillis();
                    if (typeof path !== 'string' || path === original || !path.startsWith(directory) || published > cutoff ||
                        (deletedDocument.updateTime && proof.createTime.toMillis() > deletedDocument.updateTime.toMillis()) ||
                        proof.get('accepted') !== true || proof.get('rightsUid') !== uid || proof.get('rightsReceipt') !== proof.id)
                        continue;
                    if (proof.id === removed.docId && path === initial && path.startsWith(directory + removed.docId + '_') &&
                        !path.slice(directory.length).includes('/') && typeof proof.get('checksum') === 'string' && proof.get('checksum')) {
                        older.set(path, { receipt: proof.id, published, checksum: proof.get('checksum') });
                    }
                    else if (published >= deletedDocument.createTime.toMillis() &&
                        /^revisions\/[A-Za-z0-9]{20}\/\d+_trimmed\.mp4$/.test(path.slice(directory.length)) &&
                        path.startsWith(directory + 'revisions/' + proof.id + '/') && storageObjectPath(proof.get('url'), bucket.name) === path) {
                        older.set(path, { receipt: proof.id, published });
                    }
                }
                if (page.size < 75)
                    break;
                page = await query.startAfter(page.docs[page.size - 1]).get();
            }
            for (const name of older.keys())
                files.add(name);
        }
    }
    // A retry can see a backup after the declaration or avatar disappeared.
    // Such a source must never fall through to the less restrictive poster check.
    const isVideoSource = (name) => removed.type === 'video' && !name.startsWith(thumbDir);
    const isSource = (name) => name === original || older.has(name);
    async function releasable(names) {
        if (!deletedDocument && urlPath && (await bucket.file(urlPath).exists())[0])
            return new Set();
        return avatar.firestore.runTransaction(async (tx) => {
            var _a, _b;
            const { owners: rows, paths: protectedPaths } = await fileReferences(avatar, bucket.name, tx);
            // The prefix listing also sees thumbnails a concurrent crop has uploaded
            // but has not committed. Its reservation owns them until publish or TTL.
            for (const name of names) {
                if (!name.startsWith(thumbDir))
                    continue;
                const revision = (_a = /_([A-Za-z0-9]{20})\.jpg$/.exec(name)) === null || _a === void 0 ? void 0 : _a[1];
                if (!revision)
                    continue;
                const job = await tx.get(avatar.collection('mediaRevisionJobs').doc(revision));
                if (job.exists && job.get('state') !== 'published')
                    protectedPaths.add(name);
            }
            // Earlier purchases may still deliver the original by path. Check on
            // every release pass, including retries restoring a protected backup.
            const sources = names.filter(name => isSource(name) || name.startsWith(thumbDir));
            const deliveries = avatar.firestore.collection('mediaLibraryDeliveries');
            for (const name of sources) {
                if (!protectedPaths.has(name) && !(await tx.get(deliveries.where('path', '==', name).limit(1))).empty) {
                    protectedPaths.add(name);
                }
            }
            const unchecked = new Set(sources.filter(name => !protectedPaths.has(name)));
            if (unchecked.size) {
                for (const name of await historicalPurchases(avatar, bucket.name, unchecked, tx))
                    protectedPaths.add(name);
            }
            if (deletedDocument && (await tx.get(deletedDocument.ref)).exists)
                return new Set();
            if (!deletedDocument && urlPath && protectedPaths.has(urlPath))
                return new Set();
            const occupied = new Set();
            let ambiguousSource = false;
            for (const row of rows) {
                const paths = sourcePaths(row.data, bucket.name).filter(p => p.startsWith(directory));
                if (!row.type || row.type === removed.type || paths.length) {
                    for (const id of ids(row))
                        occupied.add(id);
                    if (!paths.length && ids(row).some(id => aliases.has(id)))
                        ambiguousSource = true;
                }
                for (const path of paths) {
                    const other = sourceBasename(path);
                    if (!other)
                        continue;
                    occupied.add(other);
                    const stamp = removed.type === 'audio' && ((_b = /^(\d+)_/.exec(other)) === null || _b === void 0 ? void 0 : _b[1]);
                    if (stamp)
                        occupied.add(stamp);
                }
            }
            const occupiedIds = [...occupied];
            return new Set(names.filter(name => {
                if (protectedPaths.has(name))
                    return false;
                if (isSource(name))
                    return !ambiguousSource;
                if (isVideoSource(name))
                    return false;
                if (deletedDocument && removed.type === 'audio' && name.startsWith(privateCovers))
                    return true;
                return !occupiedIds.some(id => name.startsWith(`${thumbDir}${id}_`) ||
                    name === `${thumbDir}${id}.png` || name.startsWith(`${directory}${id}/coverImages/`));
            }));
        }, { readOnly: true });
    }
    const versions = [];
    for (const name of files) {
        try {
            const [metadata] = await bucket.file(name).getMetadata();
            const created = Date.parse(metadata.timeCreated || '');
            if (!metadata.generation || !Number.isFinite(created) || !(created < cutoff))
                continue;
            const creator = (_b = metadata.metadata) === null || _b === void 0 ? void 0 : _b.mediaDocumentId;
            if (removed.type === 'video' && creator && creator !== removed.docId)
                continue;
            if (videoRevision && name === original && ((_c = metadata.metadata) === null || _c === void 0 ? void 0 : _c.mediaRevision) &&
                metadata.metadata.mediaRevision !== relative.split('/')[1])
                continue;
            if (name !== original && name !== explicitThumb && creator && creator !== removed.docId)
                continue;
            const prior = older.get(name);
            if (prior) {
                const tags = metadata.metadata;
                if (prior.checksum) {
                    if ((tags === null || tags === void 0 ? void 0 : tags.mediaId) !== removed.docId || tags.ownerUid !== uid || tags.type !== 'video' ||
                        (metadata.md5Hash !== prior.checksum && tags.heroSourceMd5 !== prior.checksum))
                        continue;
                }
                else if ((tags === null || tags === void 0 ? void 0 : tags.mediaRevision) !== prior.receipt || created > prior.published)
                    continue;
            }
            versions.push({ name, metadata });
        }
        catch (error) {
            if (Number(error.code) !== 404)
                throw error;
        }
    }
    await (0, mediaFileRelease_1.releaseMediaFiles)(bucket, [avatar.path, deletedDocument ? 'document' : 'object', removed.type || '', removed.docId, String(cutoff)], versions, releasable, async (name, generation, backup) => {
        if (isSource(name) || isVideoSource(name))
            await reconcileRestoredOriginal(avatar, bucket, name, generation, backup);
    }, avatar);
}
async function reconcileRestoredOriginal(avatar, bucket, name, generation, backup) {
    const [meta] = await bucket.file(name).getMetadata();
    if (!meta.generation || !meta.crc32c || !meta.md5Hash || String(meta.generation) === generation)
        return;
    const [saved] = await backup.getMetadata();
    if (saved.md5Hash !== meta.md5Hash || saved.crc32c !== meta.crc32c || Number(saved.size) !== Number(meta.size))
        return;
    // Keep the paid generation immutable. A verified replacement may be
    // followed by a first download or an avatar deletion without a library row.
    const purchases = avatar.firestore.collectionGroup('purchased_media').where('avatarId', '==', avatar.id)
        .orderBy(firestore_1.FieldPath.documentId()).limit(75);
    let receipts = await purchases.get();
    while (!receipts.empty) {
        const matched = (row) => {
            var _a, _b;
            return ((_a = row.ref.parent.parent) === null || _a === void 0 ? void 0 : _a.parent.path) === 'users' &&
                row.get('avatarId') === avatar.id && !row.get('cartOrder') && !row.get('stagedOrderKey') &&
                row.get('delivery.sourceGeneration') &&
                String((_b = row.get('restoredSourceGeneration')) !== null && _b !== void 0 ? _b : row.get('delivery.sourceGeneration')) === generation &&
                storageObjectPath(row.get('delivery.mediaUrl'), bucket.name) === name;
        };
        const candidates = receipts.docs.filter(matched);
        if (candidates.length)
            await avatar.firestore.runTransaction(async (tx) => {
                for (const row of await tx.getAll(...candidates.map(doc => doc.ref))) {
                    if (matched(row))
                        tx.update(row.ref, { restoredSourceGeneration: String(meta.generation) });
                }
            });
        if (receipts.size < 75)
            break;
        receipts = await purchases.startAfter(receipts.docs[receipts.size - 1]).get();
    }
    const refs = avatar.firestore.collection('mediaLibraryDeliveries').where('path', '==', name)
        .orderBy(firestore_1.FieldPath.documentId()).limit(75);
    let page = await refs.get();
    while (!page.empty) {
        await avatar.firestore.runTransaction(async (tx) => {
            for (const row of await tx.getAll(...page.docs.map(doc => doc.ref))) {
                if (row.get('basis') === 'historical_copy' && row.get('path') === name &&
                    row.get('generation') === generation && row.get('size') === Number(meta.size) &&
                    row.get('crc32c') === meta.crc32c && row.get('md5Hash') === meta.md5Hash) {
                    tx.update(row.ref, { generation: String(meta.generation) });
                }
            }
        });
        if (page.size < 75)
            return;
        page = await refs.startAfter(page.docs[page.size - 1]).get();
    }
}
function editFile(file, avatar, cutoff) {
    var _a, _b, _c;
    const { name, metadata } = file;
    if (!metadata.generation || !(Date.parse((_a = metadata.timeCreated) !== null && _a !== void 0 ? _a : '') < cutoff) ||
        !name.startsWith(avatar.path + '/'))
        return;
    const relative = name.slice(avatar.path.length + 1);
    const tags = (_b = metadata.metadata) !== null && _b !== void 0 ? _b : {};
    const folder = relative.split('/')[0];
    const clip = /^videos\/revisions\/([A-Za-z0-9]{20})\/\d+_trimmed\.mp4$/.exec(relative);
    const crop = /^images\/recrop_([A-Za-z0-9]{20})\.(?:jpg|png)$/.exec(relative);
    const revision = (_c = clip === null || clip === void 0 ? void 0 : clip[1]) !== null && _c !== void 0 ? _c : crop === null || crop === void 0 ? void 0 : crop[1];
    if (revision) {
        if (tags.mediaRevision === revision)
            return { name, metadata, folder, revision, thumb: false };
        return;
    }
    const poster = /^(?:images|videos|documents)\/thumbs\/([^/]+?)_((?:custom_)?[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|[A-Za-z0-9]{20})\.(jpe?g|png)$/i.exec(relative);
    if (poster) {
        const [, documentId, nonce, ext] = poster;
        if (tags.mediaDocumentId && tags.mediaDocumentId !== documentId)
            return;
        if (ext === 'png') {
            if (folder !== 'documents' || nonce.length !== 20 || !tags.storageOwner || tags.mediaRevision)
                return;
            return { name, metadata, folder, documentId, thumb: true };
        }
        if (nonce.length === 20 && tags.mediaRevision !== nonce)
            return;
        return { name, metadata, folder, documentId, thumb: true, revision: nonce.length === 20 ? nonce : undefined };
    }
    const id = tags.mediaId;
    if (typeof id !== 'string' || !/^[\w-]{1,512}$/.test(id) || tags.type !== types[folder] || !tags.ownerUid)
        return;
    const base = relative.slice(folder.length + 1);
    if (!base.includes('/') && (folder === 'videos' && base.startsWith(id + '_') ||
        folder === 'images' && (base === id || base.startsWith(id + '.')))) {
        return { name, metadata, folder, documentId: id, thumb: false };
    }
    return undefined;
}
async function releaseEdits(avatar, bucket, files, event, expected) {
    const db = avatar.firestore;
    const available = (names) => db.runTransaction(async (tx) => {
        const { paths, profile, owners } = await fileReferences(avatar, bucket.name, tx, false);
        const uid = profile.get('userId');
        const allowed = new Set();
        if (!profile.exists || profile.get('deleting') || typeof uid !== 'string' || !uid || uid.includes('/') ||
            ((expected === null || expected === void 0 ? void 0 : expected.uid) && uid !== expected.uid))
            return allowed;
        const checks = names.filter(name => !paths.has(name));
        if (!checks.length)
            return allowed;
        const purchased = await historicalPurchases(avatar, bucket.name, new Set(checks), tx);
        await Promise.all(checks.map(async (name) => {
            var _a, _b;
            if (purchased.has(name))
                return;
            const file = files.find(item => item.name === name);
            // A retry can find only a private backup. A new live reference or
            // purchase still vetoes release and asks the existing helper to restore.
            if (!(await tx.get(db.collection('mediaLibraryDeliveries').where('path', '==', name).limit(1))).empty)
                return;
            if (!file) {
                allowed.add(name);
                return;
            }
            const { metadata, folder, documentId, revision, thumb } = file;
            const tags = (_a = metadata.metadata) !== null && _a !== void 0 ? _a : {};
            if (thumb && owners.some(row => row.docId === documentId && row.data.thumbUrl &&
                !storageObjectPath(row.data.thumbUrl, bucket.name)))
                return;
            if ((tags.storageOwner && tags.storageOwner !== uid) || (tags.ownerUid && tags.ownerUid !== uid) ||
                (expected && documentId && documentId !== expected.id))
                return;
            if (revision) {
                const job = await tx.get(avatar.collection('mediaRevisionJobs').doc(revision));
                if (job.exists && (job.get('ownerUid') !== uid || job.get('state') !== 'published' ||
                    job.get('collection') !== folder || !Array.isArray(job.get('paths')) || !job.get('paths').includes(name) ||
                    ((expected || documentId) && job.get('documentId') !== ((_b = expected === null || expected === void 0 ? void 0 : expected.id) !== null && _b !== void 0 ? _b : documentId))))
                    return;
            }
            else if (!thumb && (await tx.get(avatar.collection('galleryUploads').doc(documentId))).exists)
                return;
            if (!thumb) {
                const id = revision !== null && revision !== void 0 ? revision : documentId;
                const proof = await tx.get(db.collection('users').doc(uid).collection('mediaDeclarations').doc(id));
                const target = proof.get('target');
                const prefix = avatar.path + '/' + folder + '/';
                if (proof.get('rightsUid') !== uid || proof.get('rightsReceipt') !== id || proof.get('accepted') !== true ||
                    proof.get('source') !== name || typeof target !== 'string' || !target.startsWith(prefix) ||
                    !target.slice(prefix.length) || target.slice(prefix.length).includes('/') ||
                    (expected && target !== prefix + expected.id) || (documentId && target !== prefix + documentId))
                    return;
                if (revision) {
                    if (storageObjectPath(proof.get('url'), bucket.name) !== name ||
                        Date.parse(metadata.timeCreated) > proof.createTime.toMillis())
                        return;
                }
                else {
                    const checksum = proof.get('checksum');
                    if (!checksum || (metadata.md5Hash !== checksum && tags.heroSourceMd5 !== checksum))
                        return;
                }
            }
            allowed.add(name);
        }));
        return allowed;
    }, { readOnly: true });
    await (0, mediaFileRelease_1.releaseMediaFiles)(bucket, [avatar.path, ...event], files, available, (name, generation, backup) => reconcileRestoredOriginal(avatar, bucket, name, generation, backup), avatar);
}
// React to the committed pointer change, including the poster-only write made
// by extractVideoFrameAtPosition. Never remove the input before commit.
async function cleanupMediaReplacement(before, after, bucket) {
    const folder = before.ref.parent.id;
    if (!['images', 'videos', 'documents'].includes(folder) || !after.updateTime)
        return;
    const avatar = before.ref.parent.parent;
    const previous = [before.get('url'), before.get('thumbUrl')].map(url => storageObjectPath(url, bucket.name));
    const current = [after.get('url'), after.get('thumbUrl')].map(url => storageObjectPath(url, bucket.name));
    // Only the server may clear the locator of a superseded protected image.
    if (folder === 'images' && after.get('thumbnailLocator') &&
        after.get('thumbnailLocator') !== after.get('thumbUrl')) {
        await avatar.firestore.runTransaction(async (tx) => {
            var _a;
            const row = await tx.get(after.ref);
            if (row.exists && ((_a = row.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(after.createTime)) &&
                row.get('thumbnailLocator') === after.get('thumbnailLocator') &&
                row.get('thumbUrl') !== row.get('thumbnailLocator')) {
                tx.update(row.ref, { thumbnailLocator: firestore_1.FieldValue.delete(), thumbnailSource: firestore_1.FieldValue.delete() });
            }
        });
    }
    const obsolete = new Set(previous.filter((name) => !!name && name.startsWith(before.ref.parent.path + '/') && !current.includes(name)));
    if (!obsolete.size)
        return;
    const files = [];
    for (const name of obsolete) {
        try {
            const [metadata] = await bucket.file(name).getMetadata();
            const file = editFile({ name, metadata }, avatar, after.updateTime.toMillis());
            if (file)
                files.push(file);
        }
        catch (error) {
            if (Number(error.code) !== 404)
                throw error;
        }
    }
    await releaseEdits(avatar, bucket, files, ['replace', folder, before.id, String(after.updateTime.seconds),
        String(after.updateTime.nanoseconds)], { id: before.id, uid: before.get('rightsUid') });
}
// Revisit a bounded slice of older objects in the existing maintenance job.
// Store only a continuation token and the active avatar for crash recovery.
async function reconcileMediaEdits(db, bucket, now) {
    var _a, _b;
    const state = db.collection('maintenance').doc('mediaEdits');
    const checkpoint = await state.get();
    const active = checkpoint.get('active');
    if (active)
        await releaseEdits(db.collection('avatars').doc(active), bucket, [], ['edit-sweep']);
    const cutoff = now - 24 * 60 * 60 * 1000;
    let pageToken = (_a = checkpoint.get('pageToken')) !== null && _a !== void 0 ? _a : undefined;
    const deadline = Date.now() + 90000;
    for (let page = 0; page < 16; page++) {
        const [files, next] = await bucket.getFiles({ prefix: 'avatars/', autoPaginate: false, maxResults: 64, pageToken,
            matchGlob: 'avatars/*/{videos,images,documents}/**' });
        const groups = new Map();
        for (const file of files) {
            const id = file.name.split('/')[1];
            if (!id || id === '.' || id === '..')
                continue;
            const item = editFile(file, db.collection('avatars').doc(id), cutoff);
            if (!item)
                continue;
            const group = (_b = groups.get(id)) !== null && _b !== void 0 ? _b : [];
            group.push(item);
            groups.set(id, group);
        }
        for (const [id, group] of groups) {
            await state.set({ active: id }, { merge: true });
            await releaseEdits(db.collection('avatars').doc(id), bucket, group, ['edit-sweep']);
        }
        pageToken = next === null || next === void 0 ? void 0 : next.pageToken;
        await state.set({ pageToken: pageToken !== null && pageToken !== void 0 ? pageToken : null });
        if (!pageToken || Date.now() >= deadline)
            break;
    }
}
async function currentOwners(avatar, removed, tx) {
    const aliases = ids(removed);
    const found = await Promise.all(mediaCollections.map(async (name) => {
        const col = avatar.collection(name);
        const [direct, fields] = await Promise.all([
            tx.getAll(...aliases.map(id => col.doc(id))),
            tx.get(col.where('id', 'in', aliases).select('id', 'type')),
        ]);
        return [...direct, ...fields.docs].filter(d => d.exists).map(d => ({
            docId: d.id, type: types[name] || d.get('type'), data: { id: d.get('id') },
        }));
    }));
    return found.flat();
}
async function cleanupLinks(avatar, collection, removed, cutoff) {
    const playlists = await avatar.collection('playlists').select().get();
    const aliases = ids(removed);
    for (const playlist of playlists.docs) {
        for (const name of ['timelineAssets', 'items', 'timelineItems']) {
            const links = playlist.ref.collection(name);
            const byId = await links.where('mediaId', 'in', aliases).select().get();
            const candidates = new Map(byId.docs.map(d => [d.id, d.ref]));
            if (name === 'timelineAssets')
                for (const id of aliases)
                    candidates.set(id, links.doc(id));
            const byDoc = await links.where('mediaDocumentId', '==', removed.docId).select().get();
            for (const doc of byDoc.docs)
                candidates.set(doc.id, doc.ref);
            const refs = [...candidates.values()];
            for (let i = 0; i < refs.length; i += 150) {
                await avatar.firestore.runTransaction(async (tx) => {
                    if ((await tx.get(avatar.collection(collection).doc(removed.docId))).exists)
                        return;
                    const docs = await tx.getAll(...refs.slice(i, i + 150));
                    const eligible = docs.filter(d => d.exists && d.updateTime.toMillis() <= cutoff);
                    if (!eligible.length)
                        return;
                    const owners = await currentOwners(avatar, removed, tx);
                    for (const d of eligible) {
                        if (referencesDeletedMedia(d.data(), name === 'timelineAssets' ? d.id : undefined, removed, owners))
                            tx.delete(d.ref);
                    }
                });
            }
        }
    }
}
async function cleanupProfile(snap, removed, bucket, cutoff) {
    const avatar = snap.ref.parent.parent;
    const original = removed.data.url;
    if (!original)
        return;
    const path = storageObjectPath(original, bucket);
    const matches = (url) => url === original || (!!path && storageObjectPath(url, bucket) === path);
    const listField = removed.type === 'image' ? 'imageUrls' : removed.type === 'video' ? 'videoUrls'
        : removed.type === 'audio' ? 'audioUrls' : removed.type === 'document' ? 'textFileUrls' : undefined;
    if (!listField)
        return;
    const hero = removed.type === 'image' ? 'avatarImageUrl' : removed.type === 'video' ? 'training.heroVideoUrl' : undefined;
    await avatar.firestore.runTransaction(async (tx) => {
        const [current, replacement] = await tx.getAll(avatar, snap.ref);
        if (!current.exists || replacement.exists || current.updateTime.toMillis() > cutoff)
            return;
        const list = Array.isArray(current.get(listField)) ? current.get(listField) : [];
        const kept = list.filter(url => !matches(url));
        const changes = {};
        if (kept.length !== list.length)
            changes[listField] = kept;
        if (hero && matches(current.get(hero)))
            changes[hero] = kept.find(s => typeof s === 'string' && s) || firestore_1.FieldValue.delete();
        if (removed.type === 'audio') {
            const candidates = current.get('training.voice.candidates');
            if (Array.isArray(candidates) && candidates.some(matches)) {
                changes['training.voice.candidates'] = candidates.filter(url => !matches(url));
            }
            if (matches(current.get('training.voice.activeUrl'))) {
                changes['training.voice.activeUrl'] = kept.find(s => typeof s === 'string' && s) || firestore_1.FieldValue.delete();
            }
            if (matches(current.get('training.voice.lastCloneFailure.sampleKey'))) {
                changes['training.voice.lastCloneFailure'] = firestore_1.FieldValue.delete();
            }
        }
        if (!Object.keys(changes).length)
            return;
        const remaining = await inventory(avatar, tx);
        if (remaining.some(other => matches(other.data.url) || (path && ownedPaths(other.data, bucket).includes(path))))
            return;
        tx.update(avatar, changes);
    });
}
async function cleanupDeletedMedia(snap, bucket, cutoff) {
    const collection = snap.ref.parent.id;
    const type = types[collection];
    if (!type)
        return;
    const avatar = snap.ref.parent.parent;
    const removed = { docId: snap.id, type, data: snap.data() };
    const recreated = (await snap.ref.get()).exists;
    const variants = recreated ? [] : ['preview'];
    if (type === 'audio')
        variants.push('campaign-audio');
    if (type === 'image')
        variants.push('admin-image', 'admin-display-image');
    await Promise.all(variants.map(async (variant) => {
        var _a, _b, _c;
        const cached = (0, mediaPricing_1.offerPreviewPath)(avatar.id, type, snap.id, variant);
        try {
            const [metadata] = await bucket.file(cached).getMetadata();
            if (metadata.generation && ((_a = metadata.metadata) === null || _a === void 0 ? void 0 : _a.sourceCreated) === String((_b = snap.createTime) === null || _b === void 0 ? void 0 : _b.toMillis()) &&
                (variant === 'preview' || metadata.metadata.sourceNanoseconds === String((_c = snap.createTime) === null || _c === void 0 ? void 0 : _c.nanoseconds))) {
                await bucket.file(cached, { generation: metadata.generation }).delete({ ignoreNotFound: true });
            }
        }
        catch (error) {
            if (error.code !== 404)
                throw error;
        }
    }));
    if (recreated) {
        await cleanupFiles(avatar, bucket, removed, cutoff, snap);
        return;
    }
    await cleanupLinks(avatar, collection, removed, cutoff);
    await cleanupProfile(snap, removed, bucket.name, cutoff);
    await cleanupFiles(avatar, bucket, removed, cutoff, snap);
}
// A timeline asset may be explicitly removed independently from its medium.
async function cleanupDeletedAsset(snap, cutoff) {
    const items = snap.ref.parent.parent.collection('timelineItems');
    const matching = await items.where('assetId', '==', snap.id).select().get();
    for (let i = 0; i < matching.size; i += 150) {
        await snap.ref.firestore.runTransaction(async (tx) => {
            if ((await tx.get(snap.ref)).exists)
                return;
            const docs = await tx.getAll(...matching.docs.slice(i, i + 150).map(d => d.ref));
            for (const item of docs) {
                if (!item.exists || item.get('assetId') !== snap.id || item.updateTime.toMillis() > cutoff)
                    continue;
                if (item.get('type') && snap.get('type') && item.get('type') !== snap.get('type'))
                    continue;
                tx.delete(item.ref);
            }
        });
    }
}
async function cleanupDeletedObject(avatar, bucket, path, cutoff) {
    const [root, id, folder, fileName, nested] = path.split('/');
    const collection = folder === 'audio' ? 'audios' : folder;
    if (root !== 'avatars' || id !== avatar.id || !fileName || nested !== undefined || !types[collection])
        return;
    const base = sourceBasename(path);
    const isHero = folder === 'images' && fileName === 'heroImage.jpg';
    const removed = { docId: base, type: types[collection], data: { url: `gs://${bucket.name}/${path}` } };
    await cleanupFiles(avatar, bucket, removed, cutoff);
    if (isHero) {
        await avatar.firestore.runTransaction(async (tx) => {
            const current = await tx.get(avatar);
            if (storageObjectPath(current.get('avatarImageUrl'), bucket.name) === path &&
                !(await inventory(avatar, tx)).some(row => ownedPaths(row.data, bucket.name).includes(path)) &&
                !(await bucket.file(path).exists())[0]) {
                tx.update(avatar, { avatarImageUrl: firestore_1.FieldValue.delete() });
            }
        });
    }
}
// A path is eligible here only when this particular, time-bounded reservation
// created it and never published it. Legacy/unmarked output is never inferred.
async function cleanupRevisionJob(job, bucket, cutoff) {
    var _a, _b, _c;
    const avatar = job.ref.parent.parent;
    if (!['pending', 'cancelled'].includes(job.get('state')) || !/^[A-Za-z0-9]{20}$/.test(job.id))
        return;
    const collection = job.get('collection'), docId = job.get('documentId'), paths = job.get('paths');
    if (!['images', 'videos', 'documents'].includes(collection) || typeof docId !== 'string' || docId.includes('/') ||
        !Array.isArray(paths) || !paths.length || paths.length > 2)
        return;
    const folder = avatar.path + '/' + collection + '/';
    const stamp = new RegExp('^revisions/' + job.id + '/[0-9]+_trimmed\\.mp4$');
    const candidates = paths.filter((p) => typeof p === 'string' && p.startsWith(folder) &&
        (p === folder + 'thumbs/' + docId + '_' + job.id + '.jpg' ||
            (collection === 'images' && ['jpg', 'png'].some(ext => p === folder + 'recrop_' + job.id + '.' + ext)) ||
            (collection === 'videos' && stamp.test(p.slice(folder.length)))));
    if (candidates.length !== paths.length)
        return;
    const versions = [];
    for (const name of candidates) {
        try {
            const [metadata] = await bucket.file(name).getMetadata();
            const created = Date.parse((_a = metadata.timeCreated) !== null && _a !== void 0 ? _a : '');
            if (metadata.generation && ((_b = metadata.metadata) === null || _b === void 0 ? void 0 : _b.mediaRevision) === job.id && job.createTime &&
                Number.isFinite(created) && created >= job.createTime.toMillis() && created <= cutoff) {
                versions.push({ name, metadata });
            }
        }
        catch (error) {
            if (Number(error.code) !== 404)
                throw error;
        }
    }
    const available = (names) => avatar.firestore.runTransaction(async (tx) => {
        var _a;
        const [active, { paths: references }] = await Promise.all([
            tx.get(job.ref), fileReferences(avatar, bucket.name, tx),
        ]);
        if (active.exists && !(active.get('state') === 'cancelled' && ((_a = active.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(job.createTime))))
            return new Set();
        return new Set(names.filter(p => candidates.includes(p) && !references.has(p)));
    }, { readOnly: true });
    await (0, mediaFileRelease_1.releaseMediaFiles)(bucket, [job.ref.path, String((_c = job.createTime) === null || _c === void 0 ? void 0 : _c.toMillis()), 'revision'], versions, available, undefined, avatar);
}
// Both cancellation and the later TTL event check the same upload identity.
// An already-started transport may finish between these two events.
function uploadSource(job, bucket) {
    const data = job.data();
    const avatar = job.ref.parent.parent;
    if (!data || data.id !== job.id || !job.createTime || !avatar || !/^avatars\/[^/]+$/.test(avatar.path) ||
        data.avatarId !== avatar.id || data.bucket !== bucket.name || !Object.values(types).includes(data.type) ||
        typeof data.ownerUid !== 'string' || !data.ownerUid || data.ownerUid.includes('/') || typeof data.storagePath !== 'string' ||
        typeof data.originalFileName !== 'string' || !Number.isSafeInteger(data.createdAt))
        return;
    const folder = data.type === 'audio' ? 'audio' : data.type + 's';
    const dir = avatar.path + '/' + folder + '/';
    const name = data.storagePath;
    const fileName = name.slice(dir.length);
    const displayName = data.originalFileName.replace(/[^A-Za-z0-9._-]/g, '_');
    if (!name.startsWith(dir) || !fileName || fileName.includes('/') || (data.type === 'document' ? fileName !== data.createdAt + '-' + job.id + '_' + displayName :
        data.type === 'image' ? !(fileName === job.id || fileName.startsWith(job.id + '.')) :
            fileName !== job.id + '_' + displayName))
        return;
    return { data, avatar, name };
}
async function uploadedGeneration(job, bucket, source) {
    var _a, _b, _c, _d;
    const { name, data } = source;
    try {
        const [metadata] = await bucket.file(name).getMetadata();
        const expected = data.convertHero === true && data.heroResult &&
            String(metadata.generation) !== data.heroResult.sourceGeneration &&
            ((_a = metadata.metadata) === null || _a === void 0 ? void 0 : _a.heroSourceMd5) === data.contentMd5 ? data.heroResult : data;
        if (metadata.generation && ((_b = metadata.metadata) === null || _b === void 0 ? void 0 : _b.mediaId) === job.id && ((_c = metadata.metadata) === null || _c === void 0 ? void 0 : _c.ownerUid) === data.ownerUid &&
            ((_d = metadata.metadata) === null || _d === void 0 ? void 0 : _d.type) === data.type && metadata.md5Hash === expected.contentMd5 &&
            Number(metadata.size) === expected.byteLength && Date.parse(metadata.timeCreated || '') >= job.createTime.toMillis()) {
            return { name, metadata };
        }
        return 'different';
    }
    catch (error) {
        if (Number(error.code) !== 404)
            throw error;
    }
    return null;
}
async function cleanupCancelledGalleryUpload(job, bucket) {
    if (job.get('state') !== 'cancelled')
        return;
    const source = uploadSource(job, bucket);
    if (!source)
        return;
    const { name, avatar } = source;
    const version = await uploadedGeneration(job, bucket, source);
    const versions = version && version !== 'different' ? [version] : [];
    const available = (names) => avatar.firestore.runTransaction(async (tx) => {
        var _a;
        const current = await tx.get(job.ref);
        if (current.exists && (current.get('state') !== 'cancelled' || !((_a = current.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(job.createTime)))) {
            return new Set();
        }
        const { paths } = await fileReferences(avatar, bucket.name, tx);
        return new Set(names.filter(path => path === name && !paths.has(name)));
    }, { readOnly: true });
    await (0, mediaFileRelease_1.releaseMediaFiles)(bucket, [job.ref.path, String(job.createTime.toMillis()), 'cancelled-upload'], versions, available, undefined, avatar);
}
const uploadWindow = 10 * 24 * 3600 * 1000;
/** A gallery original is immutable under Storage rules. Bind consent, bytes and display URL
 * before Firestore lets the client publish. Repeating an acknowledged call reuses the result. */
async function verifyPendingTrack(db, bucket, uid, avatarId, id, url) {
    const avatar = db.doc('avatars/' + avatarId);
    const job = avatar.collection('galleryUploads').doc(id);
    const target = avatar.collection('audios').doc(id);
    const path = storageObjectPath(url, bucket.name);
    const conflict = () => new https_1.HttpsError('aborted', 'Upload changed.');
    let inspected;
    const rejected = await db.runTransaction(async (tx) => {
        const [owner, pending, medium] = await tx.getAll(avatar, job, target);
        const primary = owner.exists ? owner : await tx.get(db.doc('users/' + uid + '/avatars/' + avatarId));
        if (primary.get('userId') !== uid || primary.get('deleting') === true || (!owner.exists && primary.get('id') !== avatarId)) {
            throw new https_1.HttpsError('permission-denied', 'Avatar owner required.');
        }
        if (!pending.exists && medium.exists && medium.get('url') === url && medium.get('storagePath') === path)
            return;
        if (pending.get('state') === 'cancelled' && pending.get('trackRejection')) {
            throw new https_1.HttpsError('failed-precondition', 'Track rejected.', { reason: pending.get('trackRejection') });
        }
        const source = uploadSource(pending, bucket);
        if (!source || source.data.ownerUid !== uid || source.data.type !== 'audio' || source.name !== path ||
            !['pending', 'ready'].includes(source.data.state) || medium.exists)
            throw conflict();
        const version = await uploadedGeneration(pending, bucket, source);
        if (!version || version === 'different')
            throw conflict();
        const generation = String(version.metadata.generation);
        const prior = source.data.verifiedTrack;
        if ((prior === null || prior === void 0 ? void 0 : prior.generation) === generation && prior.url === url && prior.durationMs > 0 && prior.durationMs <= trackDuration_1.maxSingleMs)
            return;
        if ((inspected === null || inspected === void 0 ? void 0 : inspected.generation) !== generation) {
            try {
                inspected = { generation, durationMs: await (0, trackDuration_1.inspectStoredTrack)(bucket, path, generation, source.data.byteLength) };
            }
            catch (error) {
                if (!(error instanceof https_1.HttpsError) || error.code !== 'failed-precondition')
                    throw error;
                tx.update(job, { state: 'cancelled', trackRejection: error.details.reason,
                    expiresAt: firestore_1.Timestamp.fromMillis(Date.now() + uploadWindow) });
                return error;
            }
        }
        tx.update(job, { verifiedTrack: { ...inspected, url } });
        return;
    });
    if (rejected)
        throw rejected;
}
// A missing upload gets a second window for an already-authorized transfer.
// The expired marker retains the expected digest and never releases bytes.
async function resolveAbandonedGalleryUpload(job, bucket, now, expiredDeletion = false) {
    if (!job.createTime || (!expiredDeletion && job.createTime.toMillis() + uploadWindow > now) ||
        !['pending', 'expired'].includes(job.get('state')))
        return;
    const source = uploadSource(job, bucket);
    if (!source)
        return;
    const { avatar, data, name } = source;
    const target = avatar.collection(data.type === 'audio' ? 'audios' : data.type + 's').doc(job.id);
    // A repeated TTL delivery must never publish a second time after a later
    // user deletion. Only a late, complete transfer needs this receipt.
    const expiryReceipt = job.ref.collection('expiryReceipts').doc(job.createTime.seconds + '-' + job.createTime.nanoseconds);
    await avatar.firestore.runTransaction(async (tx) => {
        var _a, _b, _c;
        const [current, medium, owner] = await tx.getAll(job.ref, target, avatar);
        if (expiredDeletion) {
            if ((await tx.get(expiryReceipt)).exists)
                return;
        }
        else if (!((_a = current.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(job.updateTime)))
            return;
        const version = await uploadedGeneration(job, bucket, source);
        function retireConflict() {
            if (expiredDeletion)
                tx.create(expiryReceipt, { handledAt: firestore_1.FieldValue.serverTimestamp() });
            else
                tx.update(job.ref, { state: 'conflict', expiresAt: firestore_1.Timestamp.fromMillis(now + uploadWindow) });
        }
        if (data.rightsReceipt !== job.id || data.rightsUid !== data.ownerUid ||
            !['free', 'paid'].includes(data.rightsMode) || !data.rightsAt)
            return retireConflict();
        if (!version || version === 'different') {
            if (!expiredDeletion && current.get('state') === 'pending') {
                tx.update(job.ref, { state: 'expired', expiresAt: firestore_1.Timestamp.fromMillis(now + uploadWindow) });
            }
            return;
        }
        // Stale jobs cannot publish a replacement, claim a referenced file or
        // assign media after an ownership change. No object is deleted here.
        if ((expiredDeletion && current.exists) || medium.exists || owner.get('deleting') === true ||
            (owner.exists && (owner.get('userId') !== data.ownerUid || owner.createTime.toMillis() > job.createTime.toMillis()))) {
            return retireConflict();
        }
        if (!owner.exists) {
            const legacy = await tx.get(avatar.firestore.doc('users/' + data.ownerUid + '/avatars/' + avatar.id));
            if (legacy.get('id') !== avatar.id || legacy.get('userId') !== data.ownerUid)
                return retireConflict();
        }
        const references = await fileReferences(avatar, bucket.name, tx);
        if (references.paths.has(name))
            return retireConflict();
        let durationMs;
        if (data.type === 'audio') {
            try {
                durationMs = await (0, trackDuration_1.inspectStoredTrack)(bucket, name, String(version.metadata.generation), Number(version.metadata.size));
            }
            catch (error) {
                if (!(error instanceof https_1.HttpsError) || error.code !== 'failed-precondition')
                    throw error;
                // Keep the rejection durable so TTL cannot later publish the same file.
                if (expiredDeletion) {
                    tx.create(job.ref, { ...data, state: 'cancelled', expiresAt: firestore_1.Timestamp.fromMillis(now + uploadWindow) });
                    tx.create(expiryReceipt, { handledAt: firestore_1.FieldValue.serverTimestamp() });
                }
                else {
                    tx.update(job.ref, { state: 'cancelled', expiresAt: firestore_1.Timestamp.fromMillis(now + uploadWindow) });
                }
                return;
            }
        }
        const token = String(((_b = version.metadata.metadata) === null || _b === void 0 ? void 0 : _b.firebaseStorageDownloadTokens) || '').split(',')[0];
        if (data.profile === true || !token) {
            if (expiredDeletion) {
                const { expiresAt, ...original } = data;
                tx.create(job.ref, { ...original, state: 'ready' });
                tx.create(expiryReceipt, { handledAt: firestore_1.FieldValue.serverTimestamp() });
            }
            else {
                tx.update(job.ref, { state: 'ready', expiresAt: firestore_1.FieldValue.delete() });
            }
            return;
        }
        const latest = await uploadedGeneration(job, bucket, source);
        if (!latest || latest === 'different' || latest.metadata.generation !== version.metadata.generation ||
            latest.metadata.metageneration !== version.metadata.metageneration)
            return;
        const host = process.env.STORAGE_EMULATOR_HOST || 'https://firebasestorage.googleapis.com';
        const url = host + '/v0/b/' + bucket.name + '/o/' + encodeURIComponent(name) + '?alt=media&token=' + encodeURIComponent(token);
        const fields = {};
        for (const key of ['id', 'avatarId', 'type', 'createdAt', 'originalFileName', 'durationMs', 'aspectRatio',
            'tags', 'coverImages', 'price', 'isFree', 'useGlobalPrice', 'currency', 'platformFeePercent', 'voiceClone',
            'rightsReceipt', 'rightsUid', 'rightsMode', 'rightsAt']) {
            if (key in data)
                fields[key] = data[key];
        }
        if (data.explicitContent === true)
            fields.explicitContent = true;
        if (durationMs !== undefined)
            fields.durationMs = durationMs;
        if (((_c = data.storagePermit) === null || _c === void 0 ? void 0 : _c.storageTier) === 'premium') {
            fields.storageTier = 'premium';
            fields.storageTierOwner = data.ownerUid;
        }
        tx.create(target, { ...fields, url, storagePath: name, mediaCreatedAt: firestore_1.FieldValue.serverTimestamp() });
        if (expiredDeletion)
            tx.create(expiryReceipt, { handledAt: firestore_1.FieldValue.serverTimestamp() });
        else
            tx.delete(job.ref);
    });
}
async function reconcileGalleryUploads(db, bucket, now) {
    const query = db.collectionGroup('galleryUploads').where('state', 'in', ['pending', 'expired'])
        .orderBy(firestore_1.FieldPath.documentId()).limit(100);
    const checkpoint = db.collection('maintenance').doc('galleryUploads');
    const previous = (await checkpoint.get()).get('afterPath');
    const resume = typeof previous === 'string' && /^avatars\/[^/]+\/galleryUploads\/[^/]+$/.test(previous)
        ? previous : null;
    const deadline = Date.now() + 420000;
    let failures = 0;
    let after = resume;
    // Resume beyond a timed-out object, then wrap once to retry earlier jobs.
    // The marker is only a scan position. A failed reservation stays pending.
    scan: for (const segment of resume ? [query, query.endAt(resume)] : [query]) {
        while (true) {
            const page = await (after ? segment.startAfter(after) : segment).get();
            for (const row of page.docs) {
                if (Date.now() >= deadline) {
                    await checkpoint.set({ afterPath: after });
                    break scan;
                }
                after = row.ref.path;
                if (row.createTime.toMillis() + uploadWindow > now)
                    continue;
                // Checkpoint before potentially slow Storage and audio processing.
                await checkpoint.set({ afterPath: after });
                try {
                    await resolveAbandonedGalleryUpload(row, bucket, now);
                }
                catch (_a) {
                    failures++;
                }
            }
            if (page.size < 100)
                break;
        }
        after = null;
        await checkpoint.set({ afterPath: null });
    }
    if (failures)
        throw Error(`Gallery uploads pending retry: ${failures}`);
}
//# sourceMappingURL=mediaDeletion.js.map