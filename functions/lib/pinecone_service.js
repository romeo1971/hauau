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
exports.PineconeService = void 0;
const avatarPublication_1 = require("./avatarPublication");
const preparedContent_1 = require("./preparedContent");
const preparedAdmin = __importStar(require("firebase-admin"));
const node_crypto_1 = require("node:crypto");
/// Pinecone Service für RAG-System
/// Stand: 04.09.2025 - Vektordatenbank für KI-Avatar Training
const pinecone_1 = require("@pinecone-database/pinecone");
const memorySourceVisibility_1 = require("./memorySourceVisibility");
const https_1 = require("firebase-functions/v2/https");
class PineconeService {
    constructor() {
        // Pinecone initialisieren
        this.pinecone = new pinecone_1.Pinecone({
            apiKey: process.env.PINECONE_API_KEY.trim(),
        });
        // PYTHON-KOMPATIBILITÄT: Nutze gleichen Index wie Python-Backend
        this.indexName = process.env.PINECONE_INDEX || 'avatars-index';
        this.embeddingDim = Number(process.env.EMB_DIM || 1536);
        if (!Number.isSafeInteger(this.embeddingDim) || this.embeddingDim <= 0) {
            throw new Error('Invalid embedding dimension');
        }
    }
    /// Initialisiert den Pinecone Index
    async initializeIndex() {
        await this.ensureIndexExists(this.indexName);
    }
    /// Wartet bis ein Index bereit ist
    async waitForIndexReady(indexName) {
        const maxRetries = 30;
        let retries = 0;
        while (retries < maxRetries) {
            try {
                const index = this.pinecone.index(indexName);
                const stats = await index.describeIndexStats();
                if (stats.totalRecordCount !== undefined) {
                    console.log('Pinecone index is ready');
                    return;
                }
            }
            catch (error) {
                console.log(`Waiting for index to be ready... (${retries + 1}/${maxRetries})`);
            }
            retries++;
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
        throw new Error('Pinecone index did not become ready in time');
    }
    /// Generiert Embeddings für Text
    async generateTextEmbedding(text) {
        return (await this.generateTextEmbeddings([text]))[0];
    }
    async generateTextEmbeddings(texts) {
        var _a, _b;
        try {
            const apiKey = (_a = process.env.MISTRAL_API_KEY) === null || _a === void 0 ? void 0 : _a.trim();
            const model = process.env.MISTRAL_EMBED_MODEL || 'mistral-embed';
            if (!apiKey) {
                throw new Error('MISTRAL_API_KEY ist nicht gesetzt');
            }
            const r = await fetch('https://api.mistral.ai/v1/embeddings', {
                method: 'POST',
                signal: AbortSignal.timeout(15000),
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    model,
                    input: texts,
                }),
            });
            if (!r.ok) {
                throw new Error(`Mistral embeddings failed (HTTP ${r.status})`);
            }
            const j = await r.json();
            if (!Array.isArray(j.data) || j.data.length !== texts.length) {
                throw new Error('Incomplete embedding response');
            }
            const ordered = [];
            for (const row of j.data) {
                const index = (_b = row.index) !== null && _b !== void 0 ? _b : (texts.length === 1 ? 0 : -1);
                const vec = row.embedding;
                if (!Number.isInteger(index) || index < 0 || index >= texts.length || ordered[index] ||
                    !Array.isArray(vec) || !vec.length || !vec.every(Number.isFinite) || !vec.some(value => value !== 0)) {
                    throw new Error('Invalid text embedding');
                }
                const values = vec.slice(0, this.embeddingDim);
                ordered[index] = values.concat(Array(this.embeddingDim - values.length).fill(0));
            }
            return ordered;
        }
        catch (error) {
            console.warn('Embedding request failed');
            throw error;
        }
    }
    /// Generiert Embeddings für Bild (über Beschreibung)
    async generateImageEmbedding(imageDescription) {
        // Für Bilder verwenden wir die Beschreibung als Text-Embedding
        return this.generateTextEmbedding(imageDescription);
    }
    /// Generiert Embeddings für Video (über Beschreibung)
    async generateVideoEmbedding(videoDescription) {
        // Für Videos verwenden wir die Beschreibung als Text-Embedding
        return this.generateTextEmbedding(videoDescription);
    }
    /// Speichert Dokument mit explizitem Index-Namen (für per-avatar Indizes)
    async storeDocumentWithIndex(indexName, documentId, content, metadata, namespace) {
        try {
            // Sicherstellen dass Index existiert
            await this.ensureIndexExists(indexName);
            const index = this.pinecone.index(indexName);
            // Embedding generieren basierend auf Content-Typ
            let embedding;
            if (metadata.type === 'text') {
                embedding = await this.generateTextEmbedding(content);
            }
            else if (metadata.type === 'image') {
                embedding = await this.generateImageEmbedding(content);
            }
            else if (metadata.type === 'video') {
                embedding = await this.generateVideoEmbedding(content);
            }
            else {
                embedding = await this.generateTextEmbedding(content);
            }
            // Vektor in Pinecone speichern (mit Namespace-Support)
            if (namespace) {
                await index.namespace(namespace).upsert([
                    {
                        id: documentId,
                        values: embedding,
                        metadata: metadata,
                    },
                ]);
            }
            else {
                await index.upsert([
                    {
                        id: documentId,
                        values: embedding,
                        metadata: metadata,
                    },
                ]);
            }
        }
        catch (error) {
            console.error('Document storage failed');
            throw error;
        }
    }
    async deleteFactVector(index, namespace, id) {
        try {
            await this.pinecone.index(index).namespace(namespace).deleteOne(id);
        }
        catch (error) {
            if (!(error instanceof pinecone_1.Errors.PineconeNotFoundError))
                throw error;
        }
    }
    /// Speichert Dokument im Pinecone Index (nutzt this.indexName)
    async storeDocument(documentId, content, metadata, namespace) {
        return this.storeDocumentWithIndex(this.indexName, documentId, content, metadata, namespace);
    }
    /// Stellt sicher dass ein Index existiert (idempotent)
    async ensureIndexExists(indexName, names) {
        try {
            const available = names !== null && names !== void 0 ? names : await this.indexNames();
            const indexExists = available.has(indexName);
            if (!indexExists) {
                console.log('Creating Pinecone index');
                await this.pinecone.createIndex({
                    name: indexName,
                    dimension: this.embeddingDim,
                    metric: 'cosine',
                    spec: {
                        serverless: {
                            cloud: 'aws',
                            region: 'us-east-1',
                        },
                    },
                });
                await this.waitForIndexReady(indexName);
            }
        }
        catch (error) {
            console.error('Pinecone index initialization failed');
            throw error;
        }
    }
    async indexNames() {
        const list = await this.pinecone.listIndexes();
        if (!Array.isArray(list.indexes) || list.indexes.some(index => !(index === null || index === void 0 ? void 0 : index.name)))
            throw Error('Memory index list incomplete');
        return new Set(list.indexes.map(index => index.name));
    }
    personaMarker(index) {
        return preparedAdmin.firestore().doc('accountErasures/global/imports/personas-' + index);
    }
    // An explicit admin import replaces exactly the tagged persona set, never
    // other documents in the global namespace. Stage under immutable IDs so
    // an interrupted upload leaves the last complete set readable.
    async replacePersonas(rows, seconds) {
        if (!Array.isArray(rows) || rows.some(row => typeof (row === null || row === void 0 ? void 0 : row.documentId) !== 'string' ||
            !/^[\w.-]+\.txt#\d+$/.test(row.documentId) || typeof row.content !== 'string' || !row.content.trim() ||
            !Array.isArray(row.tags) || !row.tags.includes('scope:global_base') || row.tags.some(tag => typeof tag !== 'string')) ||
            new Set(rows.map(row => row.documentId)).size !== rows.length)
            throw new https_1.HttpsError('invalid-argument', 'Invalid persona set.');
        const index = process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data';
        const ref = this.personaMarker(index), writer = (0, node_crypto_1.randomUUID)();
        const version = (0, node_crypto_1.createHash)('sha256').update(JSON.stringify([this.embeddingDim, process.env.MISTRAL_EMBED_MODEL,
            rows.map(row => [row.documentId, row.content, row.tags])])).digest('hex');
        const alreadyActive = await ref.firestore.runTransaction(async (tx) => {
            const current = await tx.get(ref);
            if (current.get('until') > Date.now())
                throw new https_1.HttpsError('aborted', 'Persona import pending.');
            tx.set(ref, { writer, until: Date.now() + seconds * 1000 }, { merge: true });
            return current.get('active') === version;
        });
        try {
            await this.ensureIndexExists(index);
            const target = this.pinecone.index(index).namespace('global');
            if (!alreadyActive) {
                for (let i = 0; i < rows.length; i += 8) {
                    const batch = rows.slice(i, i + 8), vectors = await this.generateTextEmbeddings(batch.map(row => row.content));
                    await target.upsert(batch.map(({ documentId, content, tags }, j) => ({
                        id: version + ':' + documentId, values: vectors[j],
                        metadata: { type: 'text', userId: 'global', tags, personaRevision: version, description: content,
                            originalFileName: documentId.split('#')[0], uploadDate: new Date().toISOString(), contentType: 'text/plain', size: content.length },
                    })));
                }
            }
            await ref.firestore.runTransaction(async (tx) => {
                const current = await tx.get(ref);
                if (current.get('writer') !== writer || current.get('until') <= Date.now())
                    throw Error('Persona import expired');
                tx.update(ref, { active: version });
            });
            await target.deleteMany({ $and: [{ userId: { $eq: 'global' } }, { tags: { $in: ['scope:global_base'] } },
                    { $or: [{ personaRevision: { $exists: false } }, { personaRevision: { $ne: version } }] }] });
        }
        finally {
            await ref.firestore.runTransaction(async (tx) => {
                if ((await tx.get(ref)).get('writer') === writer)
                    tx.update(ref, { until: 0 });
            });
        }
    }
    async queryNamespace(indexName, namespace, vector, topK) {
        const shared = namespace === 'global';
        const active = shared ? (await this.personaMarker(indexName).get()).get('active') : undefined;
        // Prior to the first complete import keep legacy rows, but never expose
        // staged ones. Check hits again while the provider converges on deletes.
        const filter = active ? { $or: [{ tags: { $exists: false } }, { tags: { $nin: ['scope:global_base'] } },
                { personaRevision: { $eq: active } }] } : { personaRevision: { $exists: false } };
        const result = await this.pinecone.index(indexName).namespace(namespace).query({
            vector, topK, includeMetadata: true,
            ...(shared && { filter }),
        });
        if (!Array.isArray(result.matches))
            throw Error('Invalid memory response');
        return result.matches.filter(match => {
            const meta = match.metadata;
            if (!shared || !(meta === null || meta === void 0 ? void 0 : meta.personaRevision) && !(Array.isArray(meta === null || meta === void 0 ? void 0 : meta.tags) && meta.tags.includes('scope:global_base')))
                return true;
            return (meta === null || meta === void 0 ? void 0 : meta.personaRevision) === active;
        }).map(match => {
            var _a;
            return ({
                id: match.id, score: match.score, values: (_a = match.values) !== null && _a !== void 0 ? _a : [], metadata: match.metadata,
            });
        });
    }
    async memoryNamespace(uid, avatarId) {
        await this.ensureIndexExists(this.indexName);
        return this.pinecone.index(this.indexName).namespace(uid + '_' + avatarId);
    }
    async personalMemory(names, uid, avatar, vector, topK, onPartial) {
        if (!avatar)
            return this.queryNamespace(this.indexName, uid, vector, topK);
        const part = (s) => s.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 24);
        const historical = [this.indexName, part(uid), part(avatar)].join('-').slice(0, 45);
        const indexes = new Set([this.indexName, historical, process.env.PINECONE_INDEX || 'sunriza',
            process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data']);
        const targets = [...indexes].filter(name => names.has(name));
        const pages = await Promise.all(targets.map(name => this.queryNamespace(name, uid + '_' + avatar, vector, topK)));
        if (!pages.length)
            throw Error('No memory index available');
        if (pages.length < indexes.size) {
            onPartial === null || onPartial === void 0 ? void 0 : onPartial();
            console.warn('Memory search partial: index not found');
        }
        const origins = new Map();
        pages.forEach((page, i) => page.forEach(row => origins.set(row, targets[i])));
        const visible = await (0, memorySourceVisibility_1.visibleAvatarMemory)(uid, avatar, pages.flat(), origins);
        const ids = new Set(), chunks = new Set();
        return visible.sort((a, b) => (b.score || 0) - (a.score || 0))
            .filter(row => {
            var _a, _b;
            if (ids.has(row.id))
                return false;
            const doc = (_a = row.metadata) === null || _a === void 0 ? void 0 : _a.doc_id, part = (_b = row.metadata) === null || _b === void 0 ? void 0 : _b.chunk_index;
            if (typeof doc === 'string' && doc && typeof part === 'number' && Number.isSafeInteger(part) && part >= 0) {
                const key = JSON.stringify([doc, part]);
                if (chunks.has(key))
                    return false;
                chunks.add(key);
            }
            ids.add(row.id);
            return true;
        }).slice(0, topK);
    }
    async preparedMatches(avatarId, uid, vector, scope = null, offset = 0) {
        const db = preparedAdmin.firestore(), ref = db.collection('avatars').doc(avatarId);
        const ns = this.pinecone.index(this.indexName).namespace('prepared/v1/' + avatarId);
        // The timeline supplies context, but a fan can also ask about another offer.
        const result = await ns.query({ vector, topK: 8, includeMetadata: true });
        const preferred = scope ? (0, preparedContent_1.scopeKey)(scope) : null;
        const rank = (match) => { var _a, _b; return ((_a = match.score) !== null && _a !== void 0 ? _a : 0) + (preferred && ((_b = match.metadata) === null || _b === void 0 ? void 0 : _b.scopeKey) === preferred ? 0.02 : 0); };
        const matches = [...result.matches].sort((a, b) => rank(b) - rank(a));
        if (!matches.length)
            return [];
        return db.runTransaction(async (tx) => {
            var _a, _b;
            const profile = await tx.get(ref);
            if (!profile.exists || profile.get('deleting') || (profile.get('userId') !== uid && !(await (0, avatarPublication_1.privateChatDeadline)(profile, tx))))
                return [];
            const docs = await tx.getAll(...matches.map(r => ref.collection('preparedAnswers').doc(r.id)));
            const access = new Map();
            const rows = [];
            for (let i = 0; i < docs.length; i++) {
                const entry = docs[i].data(), hit = matches[i];
                if (!entry || entry.ownerId !== profile.get('userId') || ((_a = hit.metadata) === null || _a === void 0 ? void 0 : _a.revision) !== entry.revision)
                    continue;
                if (!access.has(entry.scopeKey))
                    access.set(entry.scopeKey, await (0, preparedContent_1.readableScope)(tx, profile, uid, entry.scope, offset).catch(() => null));
                const source = access.get(entry.scopeKey);
                if (source && source.version === entry.sourceVersion)
                    rows.push({ id: hit.id, values: [], score: hit.score, metadata: {
                            type: 'text', userId: entry.ownerId, uploadDate: '', originalFileName: hit.id, contentType: 'text/plain',
                            size: entry.answer.length, description: [source.name, entry.question, entry.answer, (_b = entry.attachment) === null || _b === void 0 ? void 0 : _b.name].filter(Boolean).join('\n')
                        } });
            }
            return rows;
        }, { readOnly: true });
    }
    async searchChatContext(query, userId, avatarId, onPartial) {
        const global = process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data';
        try {
            const [names, vector] = await Promise.all([this.indexNames(), this.generateTextEmbedding(query)]);
            const personal = this.personalMemory(names, userId, avatarId, vector, 8, onPartial);
            const shared = names.has(global) ? this.queryNamespace(global, 'global', vector, 6) : Promise.resolve([]);
            // The public supplement is optional; personal memory is required.
            if (!names.has(global))
                console.warn('Memory search partial: shared index not found');
            return await Promise.all([personal, shared.catch(() => {
                    console.warn('Memory search partial: shared query unavailable');
                    return [];
                })]);
        }
        catch (_a) {
            console.warn('Chat retrieval unavailable');
            throw new https_1.HttpsError('unavailable', 'Memory search unavailable');
        }
    }
    async searchSimilarDocuments(query, userId, topK = 5, _filter, avatarId) {
        try {
            const [names, vector] = await Promise.all([this.indexNames(), this.generateTextEmbedding(query)]);
            return await this.personalMemory(names, userId, avatarId, vector, topK);
        }
        catch (_a) {
            console.warn('Personal retrieval unavailable');
            throw new https_1.HttpsError('unavailable', 'Memory search unavailable');
        }
    }
    /// Löscht Dokument aus Pinecone
    async deleteDocument(documentId) {
        try {
            await this.initializeIndex();
            const index = this.pinecone.index(this.indexName);
            await index.deleteOne(documentId);
            console.log('Document deleted from Pinecone');
        }
        catch (error) {
            console.error('Error deleting document from Pinecone');
            throw error;
        }
    }
    // Personal imports use the UID itself as their namespace. Scope by both
    // namespace and verified metadata, never by a prefix or the default index.
    async deleteAccountImports(uid, recorded = []) {
        var _a;
        if (!uid || uid === 'global')
            throw Error('Invalid personal document owner');
        const inventory = await this.indexNames();
        const required = new Set(recorded);
        for (const name of new Set([...required, ...inventory])) {
            const index = this.pinecone.index(name);
            try {
                // Imports predating the destination ledger can live in another index.
                // An explicitly recorded write wins over stale provider statistics.
                if (!required.has(name) && name !== this.indexName &&
                    !Object.prototype.hasOwnProperty.call((_a = (await index.describeIndexStats()).namespaces) !== null && _a !== void 0 ? _a : {}, uid))
                    continue;
                await index.namespace(uid).deleteMany({ userId: { $eq: uid } });
            }
            catch (error) {
                if (!(error instanceof pinecone_1.Errors.PineconeNotFoundError))
                    throw error;
            }
        }
    }
    /// Löscht alle Dokumente eines Users
    async deleteUserDocuments(userId) {
        try {
            await this.initializeIndex();
            const index = this.pinecone.index(this.indexName);
            await index.deleteMany({
                userId: { $eq: userId },
            });
            console.log('User documents deleted from Pinecone');
        }
        catch (error) {
            console.error('Error deleting user documents from Pinecone');
            throw error;
        }
    }
    /// Generiert Kontext für KI-Avatar basierend auf Query
    async generateAvatarContext(query, userId, maxContextLength = 2000) {
        try {
            // Ähnliche Dokumente suchen
            const similarDocs = await this.searchSimilarDocuments(query, userId, 10);
            if (similarDocs.length === 0) {
                return 'Keine relevanten Informationen gefunden.';
            }
            // Kontext aus ähnlichen Dokumenten zusammenstellen
            let context = '';
            let currentLength = 0;
            for (const doc of similarDocs) {
                const docContent = this.extractContentFromMetadata(doc.metadata);
                const docText = `[${doc.metadata.type.toUpperCase()}] ${docContent}\n\n`;
                if (currentLength + docText.length <= maxContextLength) {
                    context += docText;
                    currentLength += docText.length;
                }
                else {
                    break;
                }
            }
            return context.trim();
        }
        catch (_a) {
            console.error('Error generating avatar context');
            return 'Fehler beim Generieren des Kontexts.';
        }
    }
    /// Extrahiert Content aus Metadaten
    extractContentFromMetadata(metadata) {
        if (metadata.description) {
            return metadata.description;
        }
        // Fallback basierend auf Typ
        switch (metadata.type) {
            case 'text':
                return `Textdokument: ${metadata.originalFileName}`;
            case 'image':
                return `Bild: ${metadata.originalFileName}`;
            case 'video':
                return `Video: ${metadata.originalFileName}`;
            case 'audio':
                return `Audio: ${metadata.originalFileName}`;
            default:
                return `Dokument: ${metadata.originalFileName}`;
        }
    }
    /// Index-Statistiken abrufen
    async getIndexStats() {
        try {
            await this.initializeIndex();
            const index = this.pinecone.index(this.indexName);
            const stats = await index.describeIndexStats();
            return stats;
        }
        catch (error) {
            console.error('Error getting index stats');
            throw error;
        }
    }
}
exports.PineconeService = PineconeService;
//# sourceMappingURL=pinecone_service.js.map