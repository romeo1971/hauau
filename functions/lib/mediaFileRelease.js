"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.releaseMediaFiles = releaseMediaFiles;
const node_crypto_1 = require("node:crypto");
const mediaPricing_1 = require("./mediaPricing");
const status = (error) => Number(error.code);
const maxInvocationMs = 10 * 60 * 1000;
function attributes(meta) {
    return { contentType: meta.contentType, contentEncoding: meta.contentEncoding,
        contentDisposition: meta.contentDisposition, cacheControl: meta.cacheControl, metadata: meta.metadata };
}
async function restore(row, bucket) {
    const dest = bucket.file(row.name);
    if ((await dest.exists())[0])
        return;
    try {
        await row.file.copy(dest, { ...row.attributes, preconditionOpts: { ifGenerationMatch: 0 } });
    }
    catch (error) {
        // A newer object at the destination wins. A duplicate event may have
        // completed restoration and removed its backup.
        if (status(error) !== 412 && !(status(error) === 404 && (await dest.exists())[0]))
            throw error;
    }
}
// A verified copy survives a process exit between the GCS delete and the
// subsequent Firestore read. Only its creator can delete a source using it.
async function releaseMediaFiles(bucket, event, versions, check, onRestore) {
    var _a, _b, _c;
    const prefix = 'protectedMediaCleanup/' + (0, mediaPricing_1.mediaKey)(event) + '/';
    const [earlier] = await bucket.getFiles({ prefix });
    const rows = [];
    const allowed = versions.length ? await check(versions.map(v => v.name)) : new Set();
    for (const { name, metadata } of versions) {
        if (!allowed.has(name) || !metadata.generation)
            continue;
        const generation = String(metadata.generation), original = attributes(metadata);
        const file = bucket.file(prefix + (0, node_crypto_1.randomUUID)());
        try {
            // The original download token is restoration data. It must not be
            // installed as a public download token on the private staging object.
            await bucket.file(name, { generation }).copy(file, {
                contentType: 'application/octet-stream', cacheControl: 'private, no-store',
                metadata: { source: name, version: generation, attributes: JSON.stringify(original) },
                preconditionOpts: { ifGenerationMatch: 0 },
            });
        }
        catch (error) {
            if (status(error) === 404)
                continue;
            throw error;
        }
        rows.push({ file, name, generation, attributes: original });
    }
    if (rows.length) {
        const names = rows.map(row => row.name);
        const before = await check(names);
        await Promise.all(rows.filter(row => before.has(row.name)).map(row => bucket.file(row.name, { generation: row.generation }).delete({ ignoreNotFound: true })));
        const after = await check(names);
        for (const row of rows) {
            if (before.has(row.name) && !after.has(row.name)) {
                await restore(row, bucket);
                await (onRestore === null || onRestore === void 0 ? void 0 : onRestore(row.name, row.generation, row.file));
            }
            await row.file.delete({ ignoreNotFound: true });
        }
    }
    let active = false;
    for (const file of earlier) {
        let meta;
        try {
            [meta] = await file.getMetadata();
        }
        catch (error) {
            if (status(error) === 404)
                continue;
            throw error;
        }
        const name = (_a = meta.metadata) === null || _a === void 0 ? void 0 : _a.source, generation = (_b = meta.metadata) === null || _b === void 0 ? void 0 : _b.version;
        if (typeof name !== 'string' || typeof generation !== 'string')
            throw Error('Invalid private release record');
        // A missing source with a live reference needs restoration immediately
        // on redelivery, including after a crash in the original invocation.
        if (!(await check([name])).has(name)) {
            await restore({ file, name, generation, attributes: JSON.parse(String((_c = meta.metadata) === null || _c === void 0 ? void 0 : _c.attributes)) }, bucket);
            // A retry can follow a crash after the copy and before the index update.
            await (onRestore === null || onRestore === void 0 ? void 0 : onRestore(name, generation, file));
        }
        // Never discard another invocation's safety copy while it can still be
        // between its last check and delete. The retry-enabled trigger sweeps
        // these copies after the maximum function lifetime.
        if (Date.now() - Date.parse(meta.timeCreated || '') < maxInvocationMs) {
            active = true;
            continue;
        }
        await file.delete({ ignoreNotFound: true });
    }
    if (active)
        throw Error('Media release still in progress');
}
//# sourceMappingURL=mediaFileRelease.js.map