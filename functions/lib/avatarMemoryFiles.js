"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.manageAvatarMemoryFiles = void 0;
exports.importSettings = importSettings;
exports.fileChunks = fileChunks;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const storage_1 = require("firebase-admin/storage");
const https_1 = require("firebase-functions/v2/https");
const pinecone_1 = require("@pinecone-database/pinecone");
const mediaDeletion_1 = require("./mediaDeletion");
const memorySourceVisibility_1 = require("./memorySourceVisibility");
const pinecone_service_1 = require("./pinecone_service");
const ownerStorage_1 = require("./ownerStorage");
const maxCharacters = 5000000;
const maxChunks = 5120;
function importSettings(data, direct = false) {
    var _a, _b, _c;
    const size = (_a = data.target_tokens) !== null && _a !== void 0 ? _a : (direct ? 500 : 1000);
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 200 || size > 2000) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid chunk size.');
    }
    const limit = Math.floor(size * 40 / 100);
    const overlap = (_b = data.overlap) !== null && _b !== void 0 ? _b : (direct ? 0 : Math.min(100, limit));
    const minimum = (_c = data.min_chunk_tokens) !== null && _c !== void 0 ? _c : (direct ? 1 : Math.min(700, size));
    if (typeof overlap !== 'number' || !Number.isSafeInteger(overlap) || overlap < 0 || overlap > limit ||
        typeof minimum !== 'number' || !Number.isSafeInteger(minimum) || minimum < 1 || minimum > size) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid chunk settings.');
    }
    return { size, overlap, minimum };
}
function oversized() {
    return new https_1.HttpsError('resource-exhausted', 'Memory import too large.');
}
// Split with the same four-character approximation as the standalone memory worker.
// Extending the last range avoids duplicating its overlap when merging a short tail.
function fileChunks(text, settings) {
    var _a;
    importSettings({ target_tokens: settings.size, overlap: settings.overlap, min_chunk_tokens: settings.minimum });
    if (text.length > maxCharacters * 2)
        throw oversized();
    if (text.length > maxCharacters) {
        let count = 0;
        for (const _point of text)
            if (++count > maxCharacters)
                throw oversized();
    }
    const source = text.trim(), width = Math.max(2000, settings.size * 4);
    const step = width - settings.overlap * 4;
    // Keep only UTF-16 offsets of code point boundaries we actually need.
    const starts = [], ends = [];
    let count = 0, cursor = 0;
    for (const point of source) {
        if (count % step === 0)
            starts.push(cursor);
        cursor += point.length;
        if (++count >= width && (count - width) % step === 0)
            ends.push(cursor);
    }
    const chunks = [];
    for (const [i, start] of starts.entries()) {
        const end = (_a = ends[i]) !== null && _a !== void 0 ? _a : source.length;
        if (end === source.length && i > 0 && count - i * step < 4 * settings.minimum) {
            chunks[i - 1] = source.slice(starts[i - 1]);
        }
        else {
            if (chunks.length >= maxChunks)
                throw oversized();
            chunks.push(source.slice(start, end));
        }
        if (end === source.length)
            break;
    }
    return chunks;
}
function owned(root, uid) {
    if (!root.exists || root.get('userId') !== uid || root.get('deleting') === true) {
        throw new https_1.HttpsError('permission-denied', 'Avatar access denied.');
    }
}
function urls(root) {
    const list = root.get('textFileUrls');
    return Array.isArray(list) ? list.filter((value) => typeof value === 'string') : [];
}
function selected(root, path, bucket) {
    return path === 'avatars/' + root.id + '/texts/profile.txt' ||
        urls(root).some(url => (0, mediaDeletion_1.storageObjectPath)(url, bucket) === path);
}
function profileVersion(avatar) {
    return (0, memorySourceVisibility_1.memorySourceId)(JSON.stringify(['firstName', 'lastName', 'nickname', 'birthDate', 'deathDate', 'calculatedAge']
        .map(field => avatar.get(field))));
}
// The client supplies only the local UTC offsets for displaying each calendar date.
// Both the text and its version come from a single committed owner snapshot.
function profileBytes(avatar, offsets) {
    if (!Array.isArray(offsets) || offsets.length !== 2 ||
        offsets.some(value => !Number.isSafeInteger(value) || Math.abs(value) > 14 * 60)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid date offsets.');
    }
    const date = (field, offset) => {
        const raw = avatar.get(field);
        if (raw == null)
            return;
        const value = typeof raw === 'string' ? Date.parse(raw) : typeof raw === 'number' ? raw : raw.toMillis();
        const local = new Date(value + offset * 60000);
        if (!Number.isFinite(local.getTime()))
            throw new https_1.HttpsError('failed-precondition', 'Invalid profile date.');
        return [String(local.getUTCDate()).padStart(2, '0'), String(local.getUTCMonth() + 1).padStart(2, '0'), local.getUTCFullYear()].join('.');
    };
    const name = [avatar.get('firstName'), avatar.get('lastName')].filter(Boolean).join(' ').trim();
    const nickname = avatar.get('nickname'), age = avatar.get('calculatedAge');
    const birth = date('birthDate', offsets[0]), death = date('deathDate', offsets[1]);
    return Buffer.from([name && 'Name: ' + name, nickname && 'Spitzname: ' + nickname,
        birth && 'Geburtsdatum: ' + birth, death && 'Sterbedatum: ' + death, age != null && 'Alter (berechnet): ' + age]
        .filter(Boolean).join('\n'));
}
async function saveProfile(request, initial, run, path) {
    var _a, _b;
    const uid = request.auth.uid, root = initial.ref, version = profileVersion(initial);
    const bytes = profileBytes(initial, request.data.profileDateOffsets);
    const file = (0, storage_1.getStorage)().bucket().file(path);
    const [previous] = await file.getMetadata().catch((error) => {
        if (error.code === 404)
            return [null];
        throw error;
    });
    if (((_a = previous === null || previous === void 0 ? void 0 : previous.metadata) === null || _a === void 0 ? void 0 : _a.profileVersion) === version &&
        previous.md5Hash === (0, node_crypto_1.createHash)('md5').update(bytes).digest('base64'))
        return;
    // Serialize transfers even when an object store does not enforce generation
    // conditions. An interrupted writer's lease expires after the callable timeout.
    const marker = root.collection('imports').doc('profile');
    await root.firestore.runTransaction(async (tx) => {
        const [current, ledger, removed, lease] = await tx.getAll(root, root.collection('memorySources').doc('legacy'), root.firestore.collection('accountErasures').doc(uid), marker);
        owned(current, uid);
        if (lease.get('until') > Date.now() || removed.exists || ledger.get('syncRun') !== run || profileVersion(current) !== version) {
            throw new https_1.HttpsError('aborted', 'Profile changed.');
        }
        tx.set(marker, { writer: run, until: Date.now() + 540000 });
    });
    try {
        const permit = await ownerStorage_1.reserveOwnerStorage.run({ ...request, data: { path, size: bytes.length } });
        await file.save(bytes, {
            resumable: false,
            preconditionOpts: { ifGenerationMatch: (_b = previous === null || previous === void 0 ? void 0 : previous.generation) !== null && _b !== void 0 ? _b : 0 },
            metadata: { contentType: 'text/plain', metadata: {
                    storageOwner: uid, storageToken: permit.token, storageKey: permit.key, profileVersion: version,
                } },
        });
    }
    catch (error) {
        if (error.code === 412)
            throw new https_1.HttpsError('aborted', 'Profile was replaced.');
        throw error;
    }
    finally {
        await root.firestore.runTransaction(async (tx) => {
            if ((await tx.get(marker)).get('writer') === run)
                tx.delete(marker);
        });
    }
}
function filePath(id, uid, url, bucket) {
    const path = (0, mediaDeletion_1.storageObjectPath)(url, bucket);
    const prefix = ['avatars/' + id + '/texts/', 'users/' + uid + '/uploads/texts/'].find(value => path === null || path === void 0 ? void 0 : path.startsWith(value));
    if (!path || !prefix || !path.slice(prefix.length) || path.slice(prefix.length).includes('/')) {
        throw new https_1.HttpsError('failed-precondition', 'Invalid avatar text file.');
    }
    return path;
}
const batchSize = 8;
const leaseMs = 90000;
function embeddingConfiguration(settings) {
    return (0, memorySourceVisibility_1.memorySourceId)(JSON.stringify([settings, process.env.MISTRAL_EMBED_MODEL || 'mistral-embed',
        process.env.EMB_DIM || '1536', process.env.PINECONE_INDEX || 'avatars-index']));
}
async function indexFile(root, uid, path, settings, service, budget) {
    var _a;
    const bucket = (0, storage_1.getStorage)().bucket(), file = bucket.file(path);
    const sourceId = (0, memorySourceVisibility_1.memorySourceId)(path), source = root.collection('memorySources').doc(sourceId);
    const [metadata] = await file.getMetadata(), generation = String(metadata.generation);
    const profile = path === 'avatars/' + root.id + '/texts/profile.txt' && ((_a = metadata.metadata) === null || _a === void 0 ? void 0 : _a.profileVersion);
    const currentFile = (avatar) => selected(avatar, path, bucket.name) &&
        (!profile || profileVersion(avatar) === profile);
    if (Number(metadata.size) > 4 * maxCharacters || metadata.contentEncoding === 'gzip')
        throw oversized();
    const key = (0, memorySourceVisibility_1.memorySourceId)(JSON.stringify([metadata.md5Hash || generation, embeddingConfiguration(settings)]));
    const writer = (0, node_crypto_1.randomUUID)();
    const marker = root.collection('imports').doc(writer);
    const index = process.env.PINECONE_INDEX || 'avatars-index';
    let stagedNamespace;
    const erasure = root.firestore.collection('accountErasures').doc(uid);
    async function clearRetired(targets) {
        for (const target of targets) {
            const ns = target.index === index ? (stagedNamespace !== null && stagedNamespace !== void 0 ? stagedNamespace : (stagedNamespace = await service.memoryNamespace(uid, root.id))) :
                new pinecone_1.Pinecone({ apiKey: process.env.PINECONE_API_KEY }).index(target.index).namespace(uid + '_' + root.id);
            try {
                await ns.deleteMany({ revision: { $eq: target.revision }, source_id: { $eq: sourceId } });
            }
            catch (error) {
                if (!(error instanceof pinecone_1.Errors.PineconeNotFoundError))
                    throw error;
            }
            // A slower cleanup must never acknowledge work queued by a later publish.
            await source.update({ cleanup: firestore_1.FieldValue.arrayRemove(target) });
        }
    }
    const claim = await root.firestore.runTransaction(async (tx) => {
        var _a, _b;
        const [avatar, previous, removed] = await tx.getAll(root, source, erasure);
        owned(avatar, uid);
        if (removed.exists)
            throw new https_1.HttpsError('permission-denied', 'Avatar access denied.');
        if (!currentFile(avatar))
            throw new https_1.HttpsError('aborted', 'File selection changed.');
        const current = previous.data();
        if ((current === null || current === void 0 ? void 0 : current.revoked) && (!current.removalComplete || current.generation === generation) ||
            (current === null || current === void 0 ? void 0 : current.generation) && BigInt(current.generation) > BigInt(generation)) {
            throw new https_1.HttpsError('aborted', 'File has been removed or replaced.');
        }
        if ((current === null || current === void 0 ? void 0 : current.key) === key && !current.revoked && !current.pending) {
            if (current.generation !== generation)
                tx.update(source, { generation });
            return { kind: 'unchanged', cleanup: ((_a = current.cleanup) !== null && _a !== void 0 ? _a : []) };
        }
        const prior = current === null || current === void 0 ? void 0 : current.pending;
        const resume = (prior === null || prior === void 0 ? void 0 : prior.key) === key;
        if (resume && prior.leaseUntil > Date.now())
            throw new https_1.HttpsError('aborted', 'Import already in progress.');
        const pending = { key, generation, writer, leaseUntil: Date.now() + leaseMs,
            revision: resume ? prior.revision : (0, node_crypto_1.randomUUID)(), confirmed: resume ? (_b = prior.confirmed) !== null && _b !== void 0 ? _b : 0 : 0 };
        tx.create(marker, { until: Date.now() + 540000 });
        tx.set(source, { uid, path, generation, pending }, { merge: true });
        return { ...pending, resume, kind: 'staged' };
    });
    if (claim.kind === 'unchanged') {
        await clearRetired(claim.cleanup);
        return;
    }
    let cleanup;
    try {
        const [bytes] = await bucket.file(path, { generation }).download({ decompress: false });
        const chunks = fileChunks(new TextDecoder('utf-8', { fatal: true }).decode(bytes), settings);
        budget.remaining -= chunks.length - claim.confirmed;
        if (budget.remaining < 0)
            throw oversized();
        const ns = await service.memoryNamespace(uid, root.id);
        stagedNamespace = ns;
        // Stage under immutable IDs. Readers check the Firestore revision before using a hit.
        for (let i = claim.confirmed; i < chunks.length; i += batchSize) {
            const part = chunks.slice(i, i + batchSize).map((text, k) => ({ text, offset: i + k, id: claim.revision + '-' + (i + k) }));
            // Recover acknowledgement loss between Pinecone's write and our checkpoint.
            const existing = claim.resume && i === claim.confirmed ? (await ns.fetch(part.map(row => row.id)).catch(error => {
                if (error instanceof pinecone_1.Errors.PineconeNotFoundError)
                    return { records: {} };
                throw error;
            })).records : {};
            const missing = part.filter(row => !existing[row.id]);
            if (missing.length) {
                const vectors = await service.generateTextEmbeddings(missing.map(row => row.text));
                const [current, active, deleted] = await root.firestore.getAll(root, source, erasure);
                owned(current, uid);
                if (deleted.exists || active.get('pending.writer') !== writer || !currentFile(current)) {
                    throw new https_1.HttpsError('aborted', 'Import was superseded.');
                }
                await ns.upsert(missing.map((row, k) => ({
                    id: row.id, values: vectors[k], metadata: {
                        source_id: sourceId, revision: claim.revision, text: row.text, file_path: path,
                        file_name: path.split('/').pop(), chunk_index: row.offset, user_id: uid, avatar_id: root.id,
                        source: path.endsWith('/profile.txt') ? 'profile' : 'avatar_file',
                    },
                })));
            }
            await root.firestore.runTransaction(async (tx) => {
                const [avatar, state, removed] = await tx.getAll(root, source, erasure);
                owned(avatar, uid);
                if (removed.exists || !currentFile(avatar) || state.get('pending.writer') !== writer) {
                    throw new https_1.HttpsError('aborted', 'Import was superseded.');
                }
                tx.update(source, { 'pending.confirmed': i + part.length, 'pending.leaseUntil': Date.now() + leaseMs });
            });
        }
        const [latest] = await file.getMetadata();
        if (String(latest.generation) !== generation)
            throw new https_1.HttpsError('aborted', 'Text file was replaced.');
        cleanup = await root.firestore.runTransaction(async (tx) => {
            var _a, _b;
            const [avatar, state, removed] = await tx.getAll(root, source, erasure);
            owned(avatar, uid);
            if (removed.exists)
                throw new https_1.HttpsError('permission-denied', 'Avatar access denied.');
            const retired = (_a = state.get('cleanup')) !== null && _a !== void 0 ? _a : [];
            if (state.get('revision') === claim.revision && !state.get('revoked'))
                return retired;
            if (!currentFile(avatar) || state.get('pending.writer') !== writer) {
                throw new https_1.HttpsError('aborted', 'This import has been superseded.');
            }
            const previous = state.get('revision');
            if (previous)
                retired.push({ revision: previous, index: (_b = state.get('index')) !== null && _b !== void 0 ? _b : index });
            tx.set(source, { uid, path, generation, key, index, revision: claim.revision, revoked: false, cleanup: retired,
                pending: firestore_1.FieldValue.delete(), removeRevisions: firestore_1.FieldValue.delete() }, { merge: true });
            return retired;
        });
    }
    catch (error) {
        const discard = await root.firestore.runTransaction(async (tx) => {
            const [state, avatar, removed] = await tx.getAll(source, root, erasure);
            const stale = removed.exists || avatar.get('userId') !== uid || avatar.get('deleting') === true ||
                !currentFile(avatar);
            if (state.get('pending.writer') === writer) {
                tx.update(source, stale ? { pending: firestore_1.FieldValue.delete() } : { 'pending.leaseUntil': 0 });
            }
            return stale || (state.get('revision') !== claim.revision && state.get('pending.revision') !== claim.revision);
        });
        // Deletion or replacement can finish while a provider write is still in flight.
        if (discard && stagedNamespace)
            await stagedNamespace.deleteMany({ source_id: { $eq: sourceId }, revision: { $eq: claim.revision } });
        throw error;
    }
    finally {
        await marker.delete();
    }
    await clearRetired(cleanup);
}
async function revokeFile(root, uid, url, settings, service) {
    var _a, _b;
    const bucket = (0, storage_1.getStorage)().bucket(), path = filePath(root.id, uid, url, bucket.name);
    const ownerUpload = path.startsWith('users/');
    if (path === 'avatars/' + root.id + '/texts/profile.txt')
        throw new https_1.HttpsError('invalid-argument', 'Profile data is managed separately.');
    const sourceId = (0, memorySourceVisibility_1.memorySourceId)(path), sources = root.collection('memorySources'), source = sources.doc(sourceId);
    const file = bucket.file(path);
    const [metadata] = await file.getMetadata().catch((error) => {
        if (error.code === 404)
            return [null];
        throw error;
    });
    const generation = metadata ? String(metadata.generation) : null;
    const removal = await root.firestore.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e;
        const clock = sources.doc('rawFileDeletionClock');
        const [avatar, state, legacy, tick] = await tx.getAll(root, source, sources.doc('legacy'), clock);
        owned(avatar, uid);
        const files = urls(avatar);
        if (ownerUpload && !files.includes(url) && !(state.get('uid') === uid && state.get('revoked'))) {
            throw new https_1.HttpsError('failed-precondition', 'File is not selected by this avatar.');
        }
        if (!files.includes(url) && selected(avatar, path, bucket.name)) {
            throw new https_1.HttpsError('failed-precondition', 'File selection changed.');
        }
        if (!selected(avatar, path, bucket.name) && state.get('removalComplete') && state.get('revoked') && !generation)
            return null;
        if (state.get('revoked') && state.get('generation') && generation && state.get('generation') !== generation) {
            throw new https_1.HttpsError('aborted', 'File changed during removal.');
        }
        const retired = (_a = state.get('cleanup')) !== null && _a !== void 0 ? _a : [];
        const revisions = (_b = state.get('removeRevisions')) !== null && _b !== void 0 ? _b : [...new Set([state.get('revision'), (_c = state.get('pending')) === null || _c === void 0 ? void 0 : _c.revision, ...retired.map(item => item.revision)].filter(Boolean))];
        // Share the raw import clock with the Python writers. A file in another
        // directory with the same basename has its own path guard.
        const epoch = ((_d = tick.get('epoch')) !== null && _d !== void 0 ? _d : 0) + 1;
        tx.set(clock, { epoch });
        tx.set(sources.doc('rawFile-path-' + sourceId), { uid, epoch });
        tx.set(sources.doc('rawFile-nameOnly-' + (0, memorySourceVisibility_1.memorySourceId)(path.split('/').pop())), { uid, epoch });
        tx.set(source, { uid, path, generation: (_e = generation !== null && generation !== void 0 ? generation : state.get('generation')) !== null && _e !== void 0 ? _e : null,
            revoked: true, removalComplete: false, revision: null, removeRevisions: revisions, pending: firestore_1.FieldValue.delete() }, { merge: true });
        tx.set(sources.doc('legacy'), { suppressMixed: true }, { merge: true });
        // Legacy mixed chunks lack per-file provenance. Restore from each surviving original
        // before reporting completion. A retry resumes via each file's active revision.
        return { epoch, revisions, sourceIndexes: [state.get('index'), ...retired.map(item => item.index)].filter(Boolean),
            rebuild: !legacy.get('rebuilt'), remaining: legacy.get('rebuilt') ? [] : files.filter(other => (0, mediaDeletion_1.storageObjectPath)(other, bucket.name) !== path) };
    });
    if (!removal)
        return;
    const { revisions, remaining } = removal;
    const budget = { remaining: maxChunks };
    if (removal.rebuild) {
        const profile = 'avatars/' + root.id + '/texts/profile.txt';
        if ((await bucket.file(profile).exists())[0])
            await indexFile(root, uid, profile, settings, service, budget);
    }
    for (const other of new Set(remaining)) {
        const otherPath = filePath(root.id, uid, other, bucket.name);
        if ((await sources.doc((0, memorySourceVisibility_1.memorySourceId)(otherPath)).get()).get('revoked'))
            continue;
        await indexFile(root, uid, otherPath, settings, service, budget);
    }
    const pc = new pinecone_1.Pinecone({ apiKey: process.env.PINECONE_API_KEY });
    const indexes = new Set((_a = (await pc.listIndexes()).indexes) === null || _a === void 0 ? void 0 : _a.map(index => index.name));
    const base = process.env.PINECONE_INDEX || 'avatars-index';
    const part = (s) => s.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 24);
    const historical = new Set([base, [base, part(uid), part(root.id)].join('-').slice(0, 45),
        process.env.PINECONE_INDEX || 'sunriza', process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data']);
    for (const name of new Set([...historical, ...removal.sourceIndexes])) {
        if (!indexes.has(name))
            continue;
        const index = pc.index(name);
        if (!((_b = (await index.describeIndexStats()).namespaces) === null || _b === void 0 ? void 0 : _b[uid + '_' + root.id]))
            continue;
        const ns = index.namespace(uid + '_' + root.id);
        if (revisions.length)
            await ns.deleteMany({ source_id: { $eq: sourceId }, revision: { $in: revisions } });
        if (!historical.has(name))
            continue;
        await ns.deleteMany({ $and: [{ $or: [{ raw_generation: { $exists: false } }, { raw_generation: { $lt: removal.epoch } }] },
                { $or: [{ source_id: { $exists: false } }, { source_id: { $ne: sourceId } }] }, { $or: [
                        { file_path: { $eq: path } }, { file_url: { $eq: url } },
                        { $and: [{ file_path: { $exists: false } }, { file_name: { $eq: path.split('/').pop() } }] },
                    ] }] });
        await ns.deleteMany({ $or: [
                { type: { $eq: 'meta_summary' } },
                { $and: [{ source: { $eq: 'app' } }, { doc_id: { $exists: true } }] },
                { $and: [{ type: { $eq: 'text' } }, { description: { $eq: 'app' } }] },
            ] });
    }
    // Generation precondition protects a new upload to the same historical object path.
    let preserveShared = false;
    if (ownerUpload && generation) {
        // Onboarding historically uploaded before the avatar ID existed. Another
        // avatar of the same owner can still link to the same underlying object.
        const ownedProfiles = await root.parent.where('userId', '==', uid).select('textFileUrls').get();
        preserveShared = ownedProfiles.docs.some(other => other.id !== root.id &&
            urls(other).some(value => (0, mediaDeletion_1.storageObjectPath)(value, bucket.name) === path));
    }
    if (generation && !preserveShared)
        await file.delete({ ifGenerationMatch: generation, ignoreNotFound: true });
    await root.firestore.runTransaction(async (tx) => {
        const [avatar, state] = await tx.getAll(root, source);
        owned(avatar, uid);
        if (!state.get('revoked'))
            throw new https_1.HttpsError('aborted', 'File was replaced.');
        const list = urls(avatar), after = list.filter(value => (0, mediaDeletion_1.storageObjectPath)(value, bucket.name) !== path);
        const removed = list.length - after.length, updates = { textFileUrls: after };
        if (typeof avatar.get('training.totalFiles.texts') === 'number')
            updates['training.totalFiles.texts'] = after.length;
        if (typeof avatar.get('training.totalDocuments') === 'number')
            updates['training.totalDocuments'] = Math.max(0, avatar.get('training.totalDocuments') - removed);
        tx.update(root, updates);
        tx.set(source, { removalComplete: true, cleanup: firestore_1.FieldValue.delete() }, { merge: true });
        // A concurrently added file may also originate from an old client. A future
        // removal will reconsider any new members before declaring the rebuild complete.
        tx.set(sources.doc('legacy'), { sourceIds: firestore_1.FieldValue.arrayRemove(sourceId),
            ...(after.every(item => remaining.includes(item)) ? { rebuilt: true } : {}) }, { merge: true });
    });
}
exports.manageAvatarMemoryFiles = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 540,
    secrets: ['MISTRAL_API_KEY', 'PINECONE_API_KEY'] }, async (request) => {
    const { auth, data } = request;
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in required.');
    if (typeof (data === null || data === void 0 ? void 0 : data.avatarId) !== 'string' || !data.avatarId || data.avatarId.includes('/'))
        throw new https_1.HttpsError('invalid-argument', 'Invalid avatar.');
    const settings = importSettings(data), budget = { remaining: maxChunks };
    const root = (0, firestore_1.getFirestore)().collection('avatars').doc(data.avatarId);
    const [initial, removed] = await root.firestore.getAll(root, root.firestore.collection('accountErasures').doc(auth.uid));
    owned(initial, auth.uid);
    if (removed.exists)
        throw new https_1.HttpsError('permission-denied', 'Avatar access denied.');
    const service = new pinecone_service_1.PineconeService(), bucket = (0, storage_1.getStorage)().bucket();
    if (data.action === 'delete' && typeof data.url === 'string') {
        await revokeFile(root, auth.uid, data.url, settings, service);
    }
    else if (data.action === 'syncAll') {
        const paths = new Set(urls(initial).map(url => filePath(root.id, auth.uid, url, bucket.name)));
        const changed = new Set();
        if (data.changedUrls !== undefined) {
            if (!Array.isArray(data.changedUrls))
                throw new https_1.HttpsError('invalid-argument', 'Invalid text file list.');
            for (const url of data.changedUrls) {
                const path = filePath(root.id, auth.uid, url, bucket.name);
                if (!paths.has(path))
                    throw new https_1.HttpsError('aborted', 'File selection changed.');
                changed.add(path);
            }
        }
        const ledger = root.collection('memorySources').doc('legacy');
        const sameProfile = (avatar) => data.profileDateOffsets === undefined ||
            profileVersion(initial) === profileVersion(avatar);
        const run = (0, node_crypto_1.randomUUID)();
        const configuration = embeddingConfiguration(settings);
        const oldPaths = await root.firestore.runTransaction(async (tx) => {
            const [avatar, state] = await tx.getAll(root, ledger);
            owned(avatar, auth.uid);
            if (!sameProfile(avatar) || JSON.stringify(urls(avatar)) !== JSON.stringify(urls(initial))) {
                throw new https_1.HttpsError('aborted', 'File selection changed.');
            }
            tx.set(ledger, { syncRun: run }, { merge: true });
            // Missing coverage, interrupted sync and an explicit retry recheck all selected files.
            if (!data.changedUrls || state.get('syncRun') || state.get('configuration') !== configuration)
                return null;
            const covered = state.get('sourceIds');
            return Array.isArray(covered) ? new Set(covered) : null;
        });
        const sourceIds = Array.from(paths, memorySourceVisibility_1.memorySourceId);
        const work = new Set([...paths].filter(path => !(oldPaths === null || oldPaths === void 0 ? void 0 : oldPaths.has((0, memorySourceVisibility_1.memorySourceId)(path))) || changed.has(path)));
        const profile = 'avatars/' + root.id + '/texts/profile.txt';
        if (data.profileDateOffsets !== undefined)
            await saveProfile(request, initial, run, profile);
        if ((await bucket.file(profile).exists())[0])
            work.add(profile);
        for (const path of work)
            await indexFile(root, auth.uid, path, settings, service, budget);
        await root.firestore.runTransaction(async (tx) => {
            const [current, state] = await tx.getAll(root, ledger);
            owned(current, auth.uid);
            if (state.get('syncRun') !== run || !sameProfile(current) || JSON.stringify(urls(initial)) !== JSON.stringify(urls(current))) {
                throw new https_1.HttpsError('aborted', 'File selection changed.');
            }
            tx.set(ledger, { suppressMixed: true, rebuilt: true, sourceIds, configuration, syncRun: firestore_1.FieldValue.delete() }, { merge: true });
        });
    }
    else if (data.action === 'sync') {
        const path = data.url ? filePath(root.id, auth.uid, data.url, bucket.name) : 'avatars/' + root.id + '/texts/profile.txt';
        if (!selected(initial, path, bucket.name))
            throw new https_1.HttpsError('failed-precondition', 'Unpublished file.');
        await indexFile(root, auth.uid, path, settings, service, budget);
    }
    else
        throw new https_1.HttpsError('invalid-argument', 'Invalid file action.');
    return { complete: true };
});
//# sourceMappingURL=avatarMemoryFiles.js.map