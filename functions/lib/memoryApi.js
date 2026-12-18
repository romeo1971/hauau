"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.avatarMemoryInsert = void 0;
const avatarHttpAccess_1 = require("./avatarHttpAccess");
const memorySourceVisibility_1 = require("./memorySourceVisibility");
const avatarMemoryFiles_1 = require("./avatarMemoryFiles");
const storage_1 = require("firebase-admin/storage");
const mediaDeletion_1 = require("./mediaDeletion");
const node_crypto_1 = require("node:crypto");
const https_1 = require("firebase-functions/v2/https");
const pinecone_service_1 = require("./pinecone_service");
exports.avatarMemoryInsert = (0, https_1.onRequest)({
    region: 'us-central1',
    cors: true,
    invoker: 'public',
    secrets: ['MISTRAL_API_KEY', 'PINECONE_API_KEY'],
    timeoutSeconds: 540,
    memory: '512MiB',
}, async (req, res) => {
    if (req.method === 'OPTIONS') {
        res.status(204).send('');
        return;
    }
    if (req.method !== 'POST') {
        res.status(405).json({ error: 'Method not allowed' });
        return;
    }
    try {
        const { user_id, avatar_id, full_text, source, file_name, } = req.body || {};
        if (!user_id || !avatar_id || typeof full_text !== 'string' || !full_text.trim()) {
            res.status(400).json({ error: 'user_id, avatar_id und full_text erforderlich' });
            return;
        }
        const access = await (0, avatarHttpAccess_1.authorizeAvatar)(req, res, user_id, avatar_id);
        if (!access)
            return;
        const settings = (0, avatarMemoryFiles_1.importSettings)(req.body, true);
        const parts = (0, avatarMemoryFiles_1.fileChunks)(full_text, settings);
        const defaults = settings.size === 500 && settings.overlap === 0 && settings.minimum === 1;
        const indexName = process.env.PINECONE_INDEX || 'avatars-index';
        const pinecone = new pinecone_service_1.PineconeService();
        const documentId = (0, memorySourceVisibility_1.memorySourceId)(JSON.stringify([user_id, avatar_id, source, file_name, full_text,
            ...(defaults ? [] : [settings])]));
        const namespace = `${user_id}_${avatar_id}`;
        const root = access.avatar.ref, sources = root.collection('memorySources');
        const path = typeof req.body.file_path === 'string' && req.body.file_path ||
            (req.body.file_url && (0, mediaDeletion_1.storageObjectPath)(req.body.file_url, (0, storage_1.getStorage)().bucket().name));
        const name = typeof file_name === 'string' && file_name || (path && path.split('/').pop());
        const origin = typeof source === 'string' && source || 'app';
        const sourceId = (0, memorySourceVisibility_1.memorySourceId)(JSON.stringify(['direct', documentId, path || null]));
        const entry = sources.doc(sourceId);
        const metadata = { type: 'text', userId: user_id, avatar_id, description: origin, contentType: 'text/plain', uploadDate: new Date().toISOString(),
            originalFileName: name || 'memory_insert', tags: [avatar_id], size: full_text.length,
            source_id: sourceId, legacy_mixed: origin === 'app', ...(name && { file_name: name }), ...(path && { file_path: path }) };
        const guards = (0, memorySourceVisibility_1.rawFileGuards)(metadata).map(key => sources.doc(key));
        const epochIn = async (tx) => {
            const [avatar, erasure] = await tx.getAll(root, root.firestore.collection('accountErasures').doc(user_id));
            if (erasure.exists || avatar.get('userId') !== user_id || avatar.get('deleting'))
                return null;
            if (origin === 'app' && (await tx.get(sources.doc('legacy'))).get('suppressMixed'))
                return null;
            if (path) {
                const managed = await tx.get(sources.doc((0, memorySourceVisibility_1.memorySourceId)(path)));
                if (managed.get('uid') === user_id && (managed.get('revoked') || managed.get('revision')))
                    return null;
            }
            const fences = guards.length ? await tx.getAll(...guards) : [];
            return Math.max(0, ...fences.filter(doc => doc.get('uid') === user_id).map(doc => Number(doc.get('epoch')) || 0));
        };
        const writer = (0, node_crypto_1.randomUUID)();
        const marker = root.collection('imports').doc(writer);
        const claim = await root.firestore.runTransaction(async (tx) => {
            const epoch = await epochIn(tx);
            if (epoch === null)
                return { status: 409 };
            const revision = (0, memorySourceVisibility_1.memorySourceId)(sourceId + ':' + epoch);
            const state = await tx.get(entry);
            if (state.get('revision') === revision && !state.get('revoked'))
                return { status: 200 };
            const same = state.get('staging') === revision;
            if (same && state.get('leaseUntil') > Date.now())
                return { status: 202 };
            const offset = same ? state.get('offset') || 0 : 0;
            // Claim the erasure barrier in the same transaction as the first batch.
            tx.create(marker, { until: Date.now() + 540000 });
            tx.set(entry, { uid: user_id, writer, leaseUntil: Date.now() + 540000, staging: revision, offset }, { merge: true });
            return { status: 201, epoch, revision, offset };
        });
        if (claim.status === 409) {
            res.status(409).json({ error: 'Import superseded' });
            return;
        }
        if (claim.status === 202) {
            res.set('Retry-After', '2').status(202).json({ status: 'pending', ok: false });
            return;
        }
        if (claim.status === 201) {
            const { epoch, revision } = claim;
            let written = claim.offset > 0;
            let superseded = false;
            let target;
            try {
                target = await pinecone.memoryNamespace(user_id, avatar_id);
                for (let offset = claim.offset; offset < parts.length; offset += 8) {
                    const batch = parts.slice(offset, offset + 8);
                    const embeddings = await pinecone.generateTextEmbeddings(batch);
                    const current = await root.firestore.runTransaction(async (tx) => await epochIn(tx) === epoch && (await tx.get(entry)).get('writer') === writer);
                    if (!current) {
                        superseded = true;
                        break;
                    }
                    // The remote write can succeed even when its acknowledgement is lost.
                    written = true;
                    await target.upsert(batch.map((text, i) => ({
                        // Preserve the historical ID for requests without a separate file path.
                        id: !epoch && !path && offset + i === 0 ? documentId : revision + '-' + (offset + i),
                        values: embeddings[i],
                        metadata: { ...metadata, text, chunk_index: offset + i, raw_generation: epoch, revision },
                    })));
                    const next = offset + batch.length;
                    const published = await root.firestore.runTransaction(async (tx) => {
                        if (await epochIn(tx) !== epoch || (await tx.get(entry)).get('writer') !== writer)
                            return false;
                        tx.update(entry, next === parts.length ? { offset: next, revision, index: indexName, count: next, revoked: false }
                            : { offset: next, leaseUntil: Date.now() + 540000 });
                        return true;
                    });
                    if (!published) {
                        superseded = true;
                        break;
                    }
                }
            }
            finally {
                const revoked = await root.firestore.runTransaction(async (tx) => {
                    const retired = (written || superseded) && await epochIn(tx) !== epoch;
                    if ((await tx.get(entry)).get('writer') === writer)
                        tx.update(entry, { leaseUntil: 0 });
                    return retired;
                });
                if (revoked) {
                    superseded = true;
                    if (target)
                        await target.deleteMany({ source_id: { $eq: sourceId }, revision: { $eq: revision } });
                }
                await marker.delete();
            }
            if (superseded) {
                res.status(409).json({ error: 'Import superseded' });
                return;
            }
        }
        res.status(200).json({
            namespace,
            inserted: parts.length,
            index_name: indexName,
            model: process.env.MISTRAL_EMBED_MODEL || 'mistral-embed',
        });
    }
    catch (error) {
        if (error instanceof https_1.HttpsError && ['invalid-argument', 'resource-exhausted'].includes(error.code)) {
            res.status(error.code === 'invalid-argument' ? 400 : 413).json({ error: 'Invalid import size or settings' });
            return;
        }
        console.warn('Memory import did not complete');
        res.status(503).json({ error: 'Memory import incomplete; retry' });
    }
});
//# sourceMappingURL=memoryApi.js.map