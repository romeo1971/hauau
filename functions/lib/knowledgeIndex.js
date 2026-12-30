"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.removeKnowledge = removeKnowledge;
exports.syncKnowledge = syncKnowledge;
const node_crypto_1 = require("node:crypto");
const firestore_1 = require("firebase-admin/firestore");
const pinecone_1 = require("@pinecone-database/pinecone");
const digest = (value) => (0, node_crypto_1.createHash)('sha256').update(JSON.stringify(value)).digest('hex');
const legacyId = (index, namespace, id) => 'knowledge-' + digest([index, namespace, id]);
// Called under the avatar deletion lock before the source and import ledgers
// disappear. FAQ vectors have their own namespace, outside user_avatar.
async function removeKnowledge(root, uid, pc, inventory, recorded, personalErasure = false) {
    var _a, _b;
    const prepared = 'prepared/v1/' + root.id, personal = uid + '_' + root.id;
    const targets = new Set();
    // An earlier avatar deletion may have already dropped the import ledger.
    // The account job verified ownership (or the permanent deletion receipt).
    // Address the exact two namespaces in the configured knowledge index,
    // without enumerating other avatars or relying on stale namespace counts.
    const active = process.env.PINECONE_INDEX || 'avatars-index';
    if (personalErasure && inventory.has(active)) {
        targets.add(active);
        recorded.add(active);
    }
    const markers = await root.collection('imports').select('namespace', 'indexes').get();
    for (const marker of markers.docs) {
        if (marker.id.startsWith('vector-')) {
            const namespace = marker.get('namespace');
            if (namespace === personal || namespace === prepared) {
                for (const name of (_a = marker.get('indexes')) !== null && _a !== void 0 ? _a : [])
                    (namespace === prepared ? targets : recorded).add(name);
            }
        }
    }
    // Old marker IDs contain only a digest. Match them to available indexes
    // without enumerating vectors or touching other avatars' namespaces.
    const legacy = new Set(markers.docs.filter(row => row.id.startsWith('knowledge-')).map(row => row.id));
    if (legacy.size) {
        const answers = await root.collection('preparedAnswers').select().get();
        for (const name of inventory) {
            if (legacy.delete(legacyId(name, personal, 'avatar-profile-v1')))
                recorded.add(name);
            for (const row of answers.docs)
                if (legacy.delete(legacyId(name, prepared, row.id)))
                    targets.add(name);
        }
        // A deleted FAQ can leave only an opaque old marker. The exact
        // per-avatar FAQ namespace remains attributable under the deletion lock.
        if (legacy.size)
            for (const name of inventory) {
                if (!targets.has(name) && ((_b = (await pc.index(name).describeIndexStats()).namespaces) === null || _b === void 0 ? void 0 : _b[prepared]))
                    targets.add(name);
            }
    }
    for (const name of targets) {
        try {
            await pc.index(name).namespace(prepared).deleteAll();
        }
        catch (error) {
            if (!(error instanceof pinecone_1.Errors.PineconeNotFoundError))
                throw error;
        }
    }
}
// Each target has one writer. Concurrent events can leave reconciliation to it:
// the final transaction reads the source again before releasing the claim.
async function syncKnowledge(root, source, eventId, service, namespace, id, read) {
    const index = process.env.PINECONE_INDEX || 'avatars-index';
    const imports = root.collection('imports');
    // A logical vector must have a single lease even while a deployment
    // changes its index. The old ledger was keyed by the destination, too.
    const state = imports.doc('vector-' + digest([namespace, id]));
    let candidates;
    const current = async (tx) => {
        const [avatar, marker] = await tx.getAll(root, state);
        if (avatar.get('deleting') || avatar.get('deletionReceipt'))
            return;
        const row = source.isEqual(root) ? avatar : await tx.get(source);
        const owner = avatar.get('userId');
        const item = !owner || avatar.get('deleting') ? undefined : read(row, owner);
        if (!item)
            return { marker, item, fingerprint: null };
        // A rename or other unrelated update can change the upload timestamp.
        const { uploadDate: _, ...metadata } = item.metadata;
        return { marker, item, fingerprint: digest([process.env.MISTRAL_EMBED_MODEL || 'mistral-embed',
                Number(process.env.EMB_DIM || 1536), avatar.createTime, item.text, metadata]) };
    };
    for (;;) {
        const writer = (0, node_crypto_1.randomUUID)();
        const claim = await root.firestore.runTransaction(async (tx) => {
            var _a;
            const now = await current(tx);
            if (!now)
                return;
            const { marker, item, fingerprint } = now;
            if (marker.get('until') > Date.now()) {
                // A redelivery after a killed invocation must still be retried after expiry.
                if (marker.get('target') !== index || eventId && marker.get('eventId') === eventId)
                    throw Error('Knowledge indexing still pending');
                return;
            }
            const indexes = new Set((_a = marker.get('indexes')) !== null && _a !== void 0 ? _a : []);
            let confirmed = marker.get('target') === index && marker.get('complete') === fingerprint;
            if (!marker.exists) {
                if (!candidates) {
                    const older = await tx.get(imports.orderBy(firestore_1.FieldPath.documentId()).startAt('knowledge-').endAt('knowledge-\uf8ff').limit(1));
                    if (!older.empty)
                        return { migrate: true };
                }
                else {
                    const legacy = await tx.getAll(...candidates.map(name => imports.doc(legacyId(name, namespace, id))));
                    for (const [position, row] of legacy.entries()) {
                        if (!row.exists)
                            continue;
                        if (row.get('until') > Date.now())
                            throw Error('Knowledge indexing still pending');
                        const name = candidates[position];
                        indexes.add(name);
                        if (name === index && row.get('complete') === fingerprint)
                            confirmed = true;
                        tx.delete(row.ref);
                    }
                }
            }
            if (marker.exists && item && confirmed && indexes.size === 1)
                return;
            indexes.add(index);
            // Reuse the import barrier checked by avatar erasure. The lease exceeds
            // both trigger timeouts and replaces any prior success before writing.
            tx.set(state, { writer, eventId: eventId || '', until: Date.now() + 180000, namespace, target: index,
                indexes: [...indexes], complete: confirmed ? fingerprint : null });
            return { migrate: false, item, fingerprint, indexes, confirmed };
        });
        if (!claim)
            return;
        if (claim.migrate) {
            candidates = [...new Set([index, ...await service.indexNames()])];
            continue;
        }
        let published = claim.confirmed;
        try {
            if (claim.item && !claim.confirmed) {
                await service.storeDocumentWithIndex(index, id, claim.item.text, claim.item.metadata, namespace);
                published = true;
            }
            for (const name of claim.indexes) {
                if (!claim.item || name !== index)
                    await service.deleteFactVector(name, namespace, id);
            }
            const done = await root.firestore.runTransaction(async (tx) => {
                const latest = await current(tx);
                if (!latest)
                    return true;
                const { marker, fingerprint } = latest;
                if (marker.get('writer') !== writer)
                    throw Error('Knowledge indexing claim lost');
                if (claim.item)
                    tx.set(state, { namespace, target: index, indexes: [index], complete: claim.fingerprint });
                else
                    tx.delete(state);
                return fingerprint === claim.fingerprint;
            });
            if (done)
                return;
        }
        catch (error) {
            await root.firestore.runTransaction(async (tx) => {
                // A provider can commit before a lost reply. Retain all possible
                // destinations for a retry, an index change or immediate erasure.
                if ((await tx.get(state)).get('writer') === writer) {
                    tx.update(state, { until: 0, complete: published ? claim.fingerprint : null });
                }
            });
            throw error;
        }
    }
}
//# sourceMappingURL=knowledgeIndex.js.map