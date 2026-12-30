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
exports.prepareOwnerAvatarList = exports.indexOwnerAvatarList = void 0;
exports.ownerListIndex = ownerListIndex;
exports.syncOwnerListRow = syncOwnerListRow;
const admin = __importStar(require("firebase-admin"));
const firestore_1 = require("firebase-admin/firestore");
const firestore_2 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const searchGrams_1 = require("./searchGrams");
const searchFields = ['firstName', 'nickname', 'lastName', 'city', 'postalCode', 'country'];
const backfillPageSize = 24;
// Grams find candidates. The pager checks the full substring, including for
// unusually long legacy text marked by searchGrams as overflow.
function ownerListIndex(data) {
    if (!data || !data.userId || data.createdAt == null)
        return null;
    const names = Object.fromEntries(searchFields.map(key => [key, typeof data[key] === 'string' ? data[key] : '']));
    const terms = (0, searchGrams_1.searchGrams)(Object.values(names).join(' ').toLowerCase()).sort();
    const ready = (typeof data.avatarImageUrl === 'string' && data.avatarImageUrl.length > 0) ||
        (Array.isArray(data.imageUrls) && data.imageUrls.some(url => typeof url === 'string' && url.length > 0));
    return { ...names, ready, createdAt: data.createdAt, terms };
}
function writeProjection(tx, row, next) {
    if (!next) {
        if (!row.exists)
            return false;
        tx.delete(row.ref);
        return true;
    }
    const previous = row.data();
    if (previous && Object.entries(next).every(([key, value]) => JSON.stringify(previous[key]) === JSON.stringify(value)))
        return false;
    tx.set(row.ref, next);
    return true;
}
async function syncOwnerListRow(source, eventOwners) {
    const db = source.firestore;
    await db.runTransaction(async (tx) => {
        const current = (await tx.get(source)).data();
        const owner = current === null || current === void 0 ? void 0 : current.userId;
        const owners = [...new Set([...eventOwners, owner].filter((uid) => typeof uid === 'string' && uid.length > 0 && !uid.includes('/')))];
        if (!owners.length)
            return;
        const refs = owners.map(uid => db.collection('ownerAvatarLists').doc(uid).collection('cards').doc(source.id));
        const snapshots = await tx.getAll(...refs, ...owners.map(uid => db.collection('accountErasures').doc(uid)));
        const existing = snapshots.slice(0, refs.length);
        const expected = ownerListIndex(current);
        for (const [index, row] of existing.entries()) {
            if (snapshots[refs.length + index].exists) {
                if (row.exists)
                    tx.delete(row.ref);
                continue;
            }
            const next = owners[index] === owner ? expected : null;
            if (!writeProjection(tx, row, next))
                continue;
            const sizeChanged = row.exists !== (next !== null);
            tx.set(row.ref.parent.parent, {
                revision: firestore_1.FieldValue.increment(1),
                ...(sizeChanged && { sizeRevision: firestore_1.FieldValue.increment(1) }),
            }, { merge: true });
        }
    });
}
exports.indexOwnerAvatarList = (0, firestore_2.onDocumentWritten)({ document: 'avatars/{id}', region: 'us-central1', retry: true }, async (event) => {
    if (!event.data)
        return;
    const { before, after } = event.data;
    const previousOwner = before.get('userId'), currentOwner = after.get('userId');
    if (previousOwner === currentOwner &&
        JSON.stringify(ownerListIndex(before.data())) === JSON.stringify(ownerListIndex(after.data()))) {
        return;
    }
    await syncOwnerListRow(after.ref, [previousOwner, currentOwner]);
});
// The cursor and rows commit together. Retried requests and concurrent edits
// can resume from a complete, bounded source window.
exports.prepareOwnerAvatarList = (0, https_1.onCall)({ region: 'us-central1' }, async (request) => {
    var _a, _b, _c, _d;
    const uid = (_a = request.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid || ((_d = (_c = (_b = request.auth) === null || _b === void 0 ? void 0 : _b.token) === null || _c === void 0 ? void 0 : _c.firebase) === null || _d === void 0 ? void 0 : _d.sign_in_provider) === 'anonymous') {
        throw new https_1.HttpsError('unauthenticated', 'Sign in.');
    }
    const db = admin.firestore();
    const meta = db.collection('ownerAvatarLists').doc(uid);
    return db.runTransaction(async (tx) => {
        var _a, _b, _c;
        const [state, erasure] = await tx.getAll(meta, db.collection('accountErasures').doc(uid));
        if (erasure.exists)
            throw new https_1.HttpsError('permission-denied', 'Account unavailable.');
        if (state.get('complete') === true)
            return { complete: true };
        const cursor = state.get('through');
        let query = db.collection('avatars').where('userId', '==', uid)
            .orderBy(firestore_1.FieldPath.documentId())
            .select('userId', 'createdAt', 'avatarImageUrl', 'imageUrls', ...searchFields)
            .limit(backfillPageSize);
        if (cursor)
            query = query.startAfter(cursor);
        const sources = await tx.get(query);
        const refs = sources.docs.map(doc => meta.collection('cards').doc(doc.id));
        const cards = refs.length ? await tx.getAll(...refs) : [];
        let changed = false, sizeChanged = false;
        for (const [index, card] of cards.entries()) {
            const next = ownerListIndex(sources.docs[index].data());
            if (!writeProjection(tx, card, next))
                continue;
            changed = true;
            if (card.exists !== (next !== null))
                sizeChanged = true;
        }
        const complete = sources.size < backfillPageSize;
        tx.set(meta, {
            complete,
            through: (_c = (_b = (_a = sources.docs[sources.size - 1]) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : cursor) !== null && _c !== void 0 ? _c : null,
            ...((changed || complete) && { revision: firestore_1.FieldValue.increment(1) }),
            ...(sizeChanged && { sizeRevision: firestore_1.FieldValue.increment(1) }),
        }, { merge: true });
        return { complete };
    });
});
//# sourceMappingURL=ownerAvatarListIndex.js.map