"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.mediaDocuments = mediaDocuments;
exports.updateUnchanged = updateUnchanged;
exports.avatarImageObject = avatarImageObject;
exports.repairImageThumbnail = repairImageThumbnail;
exports.publishImageThumbnail = publishImageThumbnail;
exports.restoreSelectedProfileCover = restoreSelectedProfileCover;
exports.needsVideoPoster = needsVideoPoster;
exports.attachVideoPoster = attachVideoPoster;
exports.repairOriginalName = repairOriginalName;
exports.repairDocumentThumbs = repairDocumentThumbs;
exports.repairVideoDocuments = repairVideoDocuments;
const node_crypto_1 = require("node:crypto");
const sharp_1 = __importDefault(require("sharp"));
const imageThumbnail_1 = require("./imageThumbnail");
const avatarMediaRevocation_1 = require("./avatarMediaRevocation");
const firestore_1 = require("firebase-admin/firestore");
const mediaDeletion_1 = require("./mediaDeletion");
const mediaPricing_1 = require("./mediaPricing");
async function mediaDocuments(avatar) {
    const collections = await Promise.all(Object.values(mediaPricing_1.mediaFolders).map(name => avatar.collection(name).get()));
    return collections.flatMap(rows => rows.docs);
}
function sameVersion(expected, current) {
    var _a;
    return current.exists && !!current.updateTime && !!((_a = expected.updateTime) === null || _a === void 0 ? void 0 : _a.isEqual(current.updateTime));
}
// Maintenance uses the actual document reference, including for legacy records whose
// embedded ID or type differs. A concurrent edit or document recreation wins.
async function updateUnchanged(row, fields) {
    return row.ref.firestore.runTransaction(async (tx) => {
        if (!sameVersion(row, await tx.get(row.ref)))
            return false;
        tx.update(row.ref, fields);
        return true;
    });
}
function avatarImageObject(url, bucket, avatar, declared) {
    const path = (0, mediaDeletion_1.storageObjectPath)(url, bucket);
    const prefix = `avatars/${avatar}/images/`;
    if (!path || !path.startsWith(prefix) || (declared != null && declared !== path))
        return null;
    const name = path.slice(prefix.length);
    return name && !name.includes('/') && name !== '.' && name !== '..' ? path : null;
}
// A signed link and a Firebase URL can still identify the same paid original.
// Leave genuine custom thumbnails alone and pin the source while rendering.
async function repairImageThumbnail(row, bucket) {
    if (row.ref.parent.id !== 'images')
        return false;
    const path = avatarImageObject(row.get('url'), bucket.name, row.ref.parent.path.split('/')[1], row.get('storagePath'));
    const thumb = row.get('thumbUrl');
    if (!path || thumb && (0, mediaDeletion_1.storageObjectPath)(thumb, bucket.name) !== path)
        return false;
    const original = bucket.file(path);
    try {
        const [{ generation }] = await original.getMetadata();
        if (!generation)
            return false;
        const [buf] = await bucket.file(path, { generation }).download();
        const picture = (0, sharp_1.default)(buf);
        const { width, height } = await picture.metadata();
        if (!width || !height)
            return false;
        const aspectRatio = width < height ? 9 / 16 : 16 / 9;
        const cropW = Math.min(width, Math.round(height * aspectRatio));
        const cropH = Math.min(height, Math.round(width / aspectRatio));
        const jpeg = await picture.extract({ left: Math.floor((width - cropW) / 2), top: Math.floor((height - cropH) / 2),
            width: cropW, height: cropH }).resize(720).jpeg({ quality: 80 }).toBuffer();
        if ((await original.getMetadata())[0].generation !== generation)
            return false;
        return await publishImageThumbnail(row, bucket, jpeg, aspectRatio);
    }
    catch (error) {
        if (Number(error.code) === 404)
            return false;
        throw error;
    }
}
async function publishImageThumbnail(row, bucket, jpeg, aspectRatio) {
    const nonce = (0, node_crypto_1.randomUUID)();
    const file = bucket.file(`${row.ref.parent.path}/thumbs/${row.id}_${nonce}.jpg`);
    await file.save(jpeg, { contentType: 'image/jpeg', preconditionOpts: { ifGenerationMatch: 0 },
        metadata: { cacheControl: 'private,no-store' } });
    // Capture the upload response. A later metadata lookup could see a replacement.
    const generation = file.metadata.generation;
    let writeAttempted = false;
    try {
        if (!generation)
            return false;
        const thumbUrl = (0, imageThumbnail_1.thumbnailUrl)(row.ref.parent.path.split('/')[1], row.id, nonce, String(generation));
        return await row.ref.firestore.runTransaction(async (tx) => {
            if (!sameVersion(row, await tx.get(row.ref)))
                return false;
            tx.update(row.ref, { thumbUrl, aspectRatio, thumbnailLocator: thumbUrl, thumbnailSource: row.get('url') });
            // A retry or a lost commit response cannot prove the first write failed.
            writeAttempted = true;
            return true;
        });
    }
    finally {
        if (!writeAttempted && generation) {
            await file.delete({ ifGenerationMatch: generation, ignoreNotFound: true });
        }
    }
}
// Only the profile's ordered imageUrls represent an owner's publication choice.
// Gallery rows and objects in Storage include paid originals and training files.
async function restoreSelectedProfileCover(avatar, bucket, createdUrl) {
    var _a, _b;
    if (!avatar.exists)
        return 'noImageFound';
    const current = avatar.get('avatarImageUrl');
    const urls = avatar.get('imageUrls');
    if (!Array.isArray(urls))
        return 'noImageFound';
    const selected = urls.filter((url) => typeof url === 'string' && !!url.trim());
    if (!selected.length)
        return 'noImageFound';
    if (createdUrl !== undefined && (current || selected[0] !== createdUrl))
        return 'unchanged';
    function ownedPath(url) {
        const object = (0, mediaDeletion_1.storageObjectPath)(url, bucket.name);
        const owner = avatar.get('userId');
        return object && (object.startsWith(`avatars/${avatar.id}/images/`) ||
            ((0, mediaPricing_1.validMediaId)(owner) && object.startsWith(`users/${owner}/uploads/`))) ? object : null;
    }
    if (current && createdUrl === undefined) {
        // External and separately chosen legacy covers are kept as published.
        const object = typeof current === 'string' && ownedPath(current);
        if (!object || ((_a = (await fetch(current, { method: 'HEAD', redirect: 'error' }).catch(() => null))) === null || _a === void 0 ? void 0 : _a.ok))
            return 'ok';
    }
    for (const selectedUrl of selected) {
        let replacement = selectedUrl;
        if (createdUrl === undefined) {
            const object = ownedPath(selectedUrl);
            if (object) {
                const source = bucket.file(object);
                if (!(await source.exists())[0])
                    continue;
                // Repair expired links only for an explicitly selected, owner-scoped object.
                if (!((_b = (await fetch(selectedUrl, { method: 'HEAD', redirect: 'error' }).catch(() => null))) === null || _b === void 0 ? void 0 : _b.ok)) {
                    replacement = await (0, avatarMediaRevocation_1.repairDownloadUrl)(source);
                }
            }
            else if (!/^https?:\/\//i.test(selectedUrl))
                continue;
        }
        return await updateUnchanged(avatar, { avatarImageUrl: replacement, updatedAt: Date.now() }) ? 'setFromProfile' : 'changed';
    }
    return 'noImageFound';
}
function needsVideoPoster(row, bucket) {
    const url = row.get('url');
    const thumb = row.get('thumbUrl');
    if (typeof url !== 'string' || !url)
        return false;
    if (!thumb)
        return true;
    const path = (0, mediaDeletion_1.storageObjectPath)(thumb, bucket);
    return [url, row.get('trimSourceUrl'), row.get('trimOriginalUrl')].some(source => source === thumb || (!!path && (0, mediaDeletion_1.storageObjectPath)(source, bucket) === path));
}
async function attachVideoPoster(row, signed, aspectRatio, bucket) {
    return row.ref.firestore.runTransaction(async (tx) => {
        var _a;
        const current = await tx.get(row.ref);
        if (!current.exists || !((_a = row.createTime) === null || _a === void 0 ? void 0 : _a.isEqual(current.createTime)) ||
            current.get('url') !== row.get('url') || !needsVideoPoster(current, bucket))
            return false;
        tx.update(row.ref, { thumbUrl: signed, aspectRatio: current.get('aspectRatio') || aspectRatio });
        return true;
    });
}
async function repairOriginalName(row, bucket) {
    const previous = row.get('originalFileName');
    if (previous != null && (typeof previous !== 'string' || previous.trim()))
        return;
    const url = row.get('trimOriginalUrl') || row.get('cropOriginalUrl') ||
        row.get('trimSourceUrl') || row.get('cropSourceUrl') || row.get('url');
    if (typeof url !== 'string' || !url)
        return;
    let object = (0, mediaDeletion_1.storageObjectPath)(url, bucket);
    if (!object) {
        try {
            object = decodeURIComponent(new URL(url).pathname);
        }
        catch (_a) {
            return;
        }
    }
    const name = object.split('/').pop();
    if (!name || (row.ref.parent.id === 'videos' && (/\/videos\/revisions\//.test(object) || historicTrim(name))))
        return;
    return await updateUnchanged(row, { originalFileName: name }) ? name : undefined;
}
function historicTrim(name) {
    return /^(?:\d+_trim(?:med)?|trim(?:med)?_\d+)\.mp4$/i.test(name);
}
function matchesDocumentThumb(relative, row) {
    return [row.id, row.get('id')].filter(mediaPricing_1.validMediaId).some(id => {
        if (relative.startsWith(id + '/'))
            return /^[^/]+\.(?:png|jpe?g|webp)$/i.test(relative.slice(id.length + 1));
        if (!relative.startsWith(id + '_'))
            return false;
        return /^(?:\d+(?:_[a-z0-9]*)?|[a-z0-9]{20}|(?:custom_)?[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\.(?:png|jpe?g|webp)$/i.test(relative.slice(id.length + 1));
    });
}
function soleDocumentThumb(files, prefix, row, others, bucket) {
    const candidates = files.filter(file => matchesDocumentThumb(file.name.slice(prefix.length), row));
    if (candidates.length !== 1)
        return;
    const file = candidates[0];
    const relative = file.name.slice(prefix.length);
    // Current client crop/generation writers publish the pointer after the upload.
    // A storage listing cannot tell whether that writer has finished.
    if (!relative.includes('/') && /_[a-z0-9]{20}\.(?:jpe?g|png)$/i.test(relative))
        return;
    const created = Date.parse(file.metadata.timeCreated || '');
    if (!row.createTime || !Number.isFinite(created) || created < row.createTime.toMillis())
        return;
    if (others.some(other => {
        if (other.ref.path === row.ref.path)
            return false;
        const collection = other.ref.parent.id;
        if ((collection === 'documents' || collection === 'media') && matchesDocumentThumb(relative, other))
            return true;
        const covers = other.get('coverImages');
        const urls = [other.get('url'), other.get('thumbUrl')];
        if (Array.isArray(covers))
            for (const cover of covers)
                urls.push(cover === null || cover === void 0 ? void 0 : cover.url, cover === null || cover === void 0 ? void 0 : cover.thumbUrl);
        return urls.some(url => (0, mediaDeletion_1.storageObjectPath)(url, bucket) === file.name);
    }))
        return;
    return file;
}
async function repairDocumentThumbs(avatar, bucket, documents) {
    const missing = documents.filter(row => row.ref.parent.id === 'documents' && row.get('url') && !row.get('thumbUrl'));
    if (!missing.length)
        return 0;
    const prefix = `avatars/${avatar.id}/documents/thumbs/`;
    const [files] = await bucket.getFiles({ prefix });
    const repairs = [];
    for (const row of missing) {
        const candidate = soleDocumentThumb(files, prefix, row, documents, bucket.name);
        if (!candidate)
            continue;
        const thumbUrl = await (0, avatarMediaRevocation_1.repairDownloadUrl)(candidate);
        repairs.push({ row, thumbUrl });
    }
    let fixed = 0;
    for (let start = 0; start < repairs.length; start += 100) {
        const batch = repairs.slice(start, start + 100);
        fixed += await avatar.firestore.runTransaction(async (tx) => {
            const collections = await Promise.all([...Object.values(mediaPricing_1.mediaFolders), 'media', 'voiceClone'].map(name => tx.get(avatar.collection(name).select('id', 'url', 'thumbUrl', 'coverImages'))));
            const owners = collections.flatMap(collection => collection.docs);
            const currentByPath = new Map(owners.map(owner => [owner.ref.path, owner]));
            let changed = 0;
            for (const { row, thumbUrl } of batch) {
                const current = currentByPath.get(row.ref.path);
                if (!current || !sameVersion(row, current) || !soleDocumentThumb(files, prefix, current, owners, bucket.name))
                    continue;
                tx.update(row.ref, { thumbUrl });
                changed++;
            }
            return changed;
        });
    }
    return fixed;
}
function profileVideoUrls(profile, bucket) {
    const list = profile.get('videoUrls');
    const urls = new Map();
    for (const url of [...(Array.isArray(list) ? list : []), profile.get('training.heroVideoUrl')]) {
        const object = (0, mediaDeletion_1.storageObjectPath)(url, bucket);
        if (object && typeof url === 'string')
            urls.set(object, url);
    }
    return urls;
}
async function repairVideoDocuments(profile, bucket) {
    var _a, _b;
    const avatar = profile.ref;
    const prefix = `avatars/${avatar.id}/videos/`;
    const candidates = [];
    let skipped = 0;
    for (const [object, url] of profileVideoUrls(profile, bucket.name)) {
        const name = object.slice(prefix.length);
        if (!object.startsWith(prefix) || !/^[^/]+\.(?:mp4|mov|webm|m4v|mkv|avi|mpg|mpeg|3gp)$/i.test(name)
            || historicTrim(name)) {
            skipped++;
            continue;
        }
        const file = bucket.file(object);
        let metadata;
        try {
            [metadata] = await file.getMetadata();
        }
        catch (error) {
            if (Number(error.code) !== 404)
                throw error;
            skipped++;
            continue;
        }
        const fields = metadata.metadata || {};
        const parts = /^([^_]+)_(.+)$/.exec(name);
        const prefixId = (parts === null || parts === void 0 ? void 0 : parts[1]) || '';
        // Profile uploads can allocate the document ID independently of the filename.
        // Only the old timestamp naming convention provides a fallback without metadata.
        const id = (_a = fields.mediaId) !== null && _a !== void 0 ? _a : (/^\d+$/.test(prefixId) ? prefixId : undefined);
        if (!(0, mediaPricing_1.validMediaId)(id) || /^__.*__$/.test(id) || (fields.type != null && fields.type !== 'video')) {
            skipped++;
            continue;
        }
        const timestamp = Number((_b = /^(\d+)(?:-|$)/.exec(id)) === null || _b === void 0 ? void 0 : _b[1]);
        const createdAt = Number.isSafeInteger(timestamp) ? timestamp : Date.parse(metadata.timeCreated || '');
        if (!Number.isFinite(createdAt)) {
            skipped++;
            continue;
        }
        candidates.push({ id, prefixId, object, url, createdAt,
            originalFileName: typeof fields.originalFileName === 'string' && fields.originalFileName.trim()
                ? fields.originalFileName : (parts === null || parts === void 0 ? void 0 : parts[2]) || name });
    }
    const claims = new Map();
    for (const item of candidates) {
        for (const id of new Set([item.id, item.prefixId].filter(Boolean)))
            claims.set(id, (claims.get(id) || 0) + 1);
    }
    const unique = candidates.filter(item => claims.get(item.id) === 1 && (!item.prefixId || claims.get(item.prefixId) === 1));
    skipped += candidates.length - unique.length;
    const created = [];
    for (let start = 0; start < unique.length; start += 100) {
        const batch = unique.slice(start, start + 100);
        const committed = await avatar.firestore.runTransaction(async (tx) => {
            if (!sameVersion(profile, await tx.get(avatar)))
                return [];
            const owners = await Promise.all([...Object.values(mediaPricing_1.mediaFolders), 'media', 'voiceClone'].map(collection => tx.get(avatar.collection(collection).select('id', 'url', 'storagePath', 'trimSourceUrl', 'trimOriginalUrl'))));
            const occupiedIds = new Set();
            const occupiedPaths = new Set();
            for (const row of owners.flatMap(collection => collection.docs)) {
                if (['videos', 'media'].includes(row.ref.parent.id)) {
                    for (const key of [row.id, row.get('id')])
                        if ((0, mediaPricing_1.validMediaId)(key))
                            occupiedIds.add(key);
                }
                const stored = row.get('storagePath');
                if (typeof stored === 'string')
                    occupiedPaths.add(stored);
                for (const value of [row.get('url'), row.get('trimSourceUrl'), row.get('trimOriginalUrl')]) {
                    const path = (0, mediaDeletion_1.storageObjectPath)(value, bucket.name);
                    if (path)
                        occupiedPaths.add(path);
                }
            }
            const additions = batch.filter(item => !occupiedIds.has(item.id) && !occupiedIds.has(item.prefixId) && !occupiedPaths.has(item.object));
            for (const item of additions) {
                tx.create(avatar.collection('videos').doc(item.id), {
                    mediaCreatedAt: firestore_1.FieldValue.serverTimestamp(),
                    id: item.id, avatarId: avatar.id, type: 'video', url: item.url, storagePath: item.object,
                    createdAt: item.createdAt, originalFileName: item.originalFileName, tags: ['video'],
                });
            }
            return additions;
        });
        created.push(...committed);
        skipped += batch.length - committed.length;
    }
    return { created, skipped };
}
//# sourceMappingURL=mediaMaintenance.js.map