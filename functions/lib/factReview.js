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
exports.syncReviewedFact = exports.updateAvatarFact = exports.listAvatarFacts = void 0;
const admin = __importStar(require("firebase-admin"));
const crypto_1 = require("crypto");
const https_1 = require("firebase-functions/v2/https");
const firestore_1 = require("firebase-functions/v2/firestore");
const pinecone_service_1 = require("./pinecone_service");
const region = 'us-central1';
const reviewStatuses = ['pending', 'approved', 'rejected', 'deleted'];
const factFields = ['fact_text', 'confidence', 'scope', 'status', 'created_at', 'updated_at',
    'author_email', 'author_display_name', 'author_hash', 'history'];
function factItem(doc) {
    const data = doc.data();
    const item = { fact_id: doc.id };
    for (const field of factFields) {
        if (data[field] !== undefined)
            item[field] = data[field];
    }
    return item;
}
function documentId(value) {
    if (typeof value !== 'string' || !value || value.includes('/') || value === '.' || value === '..') {
        throw new https_1.HttpsError('invalid-argument', 'Invalid document ID.');
    }
    return value;
}
async function requireAvatarOwner(uid, avatar, tx) {
    const db = admin.firestore();
    const root = await tx.get(db.collection('avatars').doc(avatar));
    if (root.exists ? root.get('userId') === uid :
        (await tx.get(db.collection('users').doc(uid).collection('avatars').doc(avatar))).exists)
        return;
    throw new https_1.HttpsError('permission-denied', 'Avatar access denied.');
}
exports.listAvatarFacts = (0, https_1.onCall)({ region }, async ({ auth, data }) => {
    var _a, _b;
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to review facts.');
    const avatar = documentId(data === null || data === void 0 ? void 0 : data.avatar_id);
    const status = (_a = data.status) !== null && _a !== void 0 ? _a : 'pending';
    const limit = (_b = data.limit) !== null && _b !== void 0 ? _b : 20;
    if (!reviewStatuses.includes(status) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid list parameters.');
    }
    const db = admin.firestore();
    const facts = db.collection('avatarFactsQueue');
    return db.runTransaction(async (tx) => {
        await requireAvatarOwner(auth.uid, avatar, tx);
        let query = facts.where('avatar_id', '==', avatar).where('status', '==', status)
            .orderBy('created_at', 'desc');
        if (data.cursor != null) {
            const cursor = await tx.get(facts.doc(documentId(data.cursor)));
            if (!cursor.exists || cursor.get('avatar_id') !== avatar) {
                throw new https_1.HttpsError('invalid-argument', 'Invalid page cursor.');
            }
            query = query.startAfter(cursor);
        }
        const page = (await tx.get(query.limit(limit + 1))).docs;
        const hasMore = page.length > limit;
        return { items: page.slice(0, limit).map(factItem), has_more: hasMore,
            next_cursor: hasMore ? page[limit - 1].id : null };
    }, { readOnly: true });
});
exports.updateAvatarFact = (0, https_1.onCall)({ region }, async ({ auth, data }) => {
    if (!auth)
        throw new https_1.HttpsError('unauthenticated', 'Sign in to review facts.');
    const avatar = documentId(data === null || data === void 0 ? void 0 : data.avatar_id);
    const ref = admin.firestore().collection('avatarFactsQueue').doc(documentId(data.fact_id));
    const next = data.new_status;
    if (!['approved', 'rejected', 'deleted'].includes(next) ||
        (data.note != null && typeof data.note !== 'string')) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid review decision.');
    }
    return admin.firestore().runTransaction(async (tx) => {
        var _a;
        await requireAvatarOwner(auth.uid, avatar, tx);
        const snap = await tx.get(ref);
        if (!snap.exists || snap.get('avatar_id') !== avatar || snap.get('user_id') !== auth.uid) {
            throw new https_1.HttpsError('permission-denied', 'Fact access denied.');
        }
        const previous = snap.get('status');
        const item = factItem(snap);
        if (previous === next)
            return { fact: item };
        if (previous === 'deleted' || (next !== 'deleted' && previous !== 'pending')) {
            throw new https_1.HttpsError('failed-precondition', 'Fact has already been reviewed.');
        }
        const now = Date.now();
        const history = Array.isArray(item.history) ? [...item.history] : [];
        history.push({ action: next, at: now, by: (0, crypto_1.createHash)('sha256').update(auth.uid).digest('hex').slice(0, 16),
            note: (_a = data.note) !== null && _a !== void 0 ? _a : null });
        const update = { status: next, updated_at: now, history };
        tx.update(ref, update);
        return { fact: { ...item, ...update } };
    });
});
// The committed review is the source of truth. A retry reads the current decision,
// so a late approval event cannot permanently restore a deleted vector.
exports.syncReviewedFact = (0, firestore_1.onDocumentUpdated)({
    document: 'avatarFactsQueue/{factId}', region, retry: true,
    secrets: ['MISTRAL_API_KEY', 'PINECONE_API_KEY'],
}, async (event) => {
    const change = event.data;
    if (!change || change.before.get('status') === change.after.get('status'))
        return;
    const ref = change.after.ref;
    const pinecone = new pinecone_service_1.PineconeService();
    let snapshot = await ref.get();
    while (snapshot.exists) {
        const fact = snapshot.data();
        if (fact.status !== 'approved' && fact.status !== 'deleted')
            return;
        const base = process.env.PINECONE_INDEX || 'avatars-index';
        const part = (s) => s.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 24);
        const index = (process.env.PINECONE_INDEX_MODE || 'per_avatar').toLowerCase() === 'per_avatar'
            ? `${base}-${part(fact.user_id)}-${part(fact.avatar_id)}`.slice(0, 45) : base;
        const namespace = `${fact.user_id}_${fact.avatar_id}`;
        const id = `fact-${ref.id}`;
        if (fact.status === 'approved') {
            await pinecone.storeDocumentWithIndex(index, id, fact.fact_text, {
                type: 'approved_fact', fact_id: ref.id, user_id: fact.user_id, avatar_id: fact.avatar_id,
                text: fact.fact_text, created_at: fact.updated_at, source: 'fact_review',
            }, namespace);
        }
        else {
            await pinecone.deleteFactVector(index, namespace, id);
        }
        snapshot = await ref.get();
        if (snapshot.get('status') === fact.status)
            return;
    }
});
//# sourceMappingURL=factReview.js.map