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
exports.deleteOwnedAvatar = void 0;
exports.removeChatMemory = removeChatMemory;
exports.eraseOwnedAvatar = eraseOwnedAvatar;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const pinecone_1 = require("@pinecone-database/pinecone");
const mediaPricing_1 = require("./mediaPricing");
const mediaMoment_1 = require("./mediaMoment");
const mediaDeletion_1 = require("./mediaDeletion");
// Receipts survive a seller deletion. Finish any delivery that still depends
// on this avatar's Storage prefix before releasing that prefix.
async function protectPurchases(db, id, owner) {
    var _a, _b, _c, _d, _e, _f;
    const bucket = admin.storage().bucket();
    const receipts = await db.collectionGroup('purchased_media').where('avatarId', '==', id).get();
    for (const row of receipts.docs) {
        const buyer = row.ref.parent.parent;
        if (!buyer || buyer.parent.path !== 'users')
            continue;
        const data = row.data();
        const original = (_b = (_a = data.delivery) === null || _a === void 0 ? void 0 : _a.mediaUrl) !== null && _b !== void 0 ? _b : data.mediaUrl;
        const path = (0, mediaDeletion_1.storageObjectPath)(original, bucket.name);
        const linked = (_d = (_c = data.momentId) !== null && _c !== void 0 ? _c : data.stripeSessionId) !== null && _d !== void 0 ? _d : row.id;
        if (!(0, mediaPricing_1.validMediaId)(linked))
            throw new Error('Invalid purchased moment reference');
        const moment = await buyer.collection('moments').doc(linked).get();
        const buyerCopy = async (url) => {
            const path = (0, mediaDeletion_1.storageObjectPath)(url, bucket.name);
            return !!(path === null || path === void 0 ? void 0 : path.startsWith('users/' + buyer.id + '/moments/' + id + '/')) &&
                (await bucket.file(path).exists())[0];
        };
        if (await buyerCopy(data.storedUrl) || await buyerCopy(moment.get('storedUrl')))
            continue;
        if (!(path === null || path === void 0 ? void 0 : path.startsWith('avatars/' + id + '/'))) {
            if (!original && !moment.get('storedUrl'))
                throw new Error('Historical delivery requires resolution');
            continue;
        }
        const asset = (_e = data.delivery) !== null && _e !== void 0 ? _e : {
            avatarId: id, sellerId: owner, mediaUrl: original, mediaName: data.mediaName || row.id,
            mediaId: data.mediaId || row.id, mediaType: data.type, price: (_f = data.price) !== null && _f !== void 0 ? _f : 0, currency: data.currency || 'EUR',
        };
        if (asset.avatarId !== id || (asset.sellerId && asset.sellerId !== owner)) {
            throw new Error('Ambiguous purchased media source');
        }
        if (!data.stagedOrderKey) {
            const [meta] = await bucket.file(path).getMetadata();
            if (asset.sourceGeneration ? String(meta.generation) !== asset.sourceGeneration :
                Date.parse(meta.timeCreated || '') > row.createTime.toMillis()) {
                throw new Error('Purchased source generation changed');
            }
        }
        const ref = moment.exists && moment.get('avatarId') === id &&
            moment.get('originalUrl') === original ? moment.ref : row.ref;
        const url = await (0, mediaMoment_1.copyPurchasedAsset)(ref, buyer.id, asset, data.stagedOrderKey);
        if (ref.path !== row.ref.path)
            await row.ref.update({ storedUrl: url });
    }
}
async function removeMemory(uid, id, pinecone, indexes) {
    var _a;
    const base = process.env.PINECONE_INDEX || 'avatars-index';
    const part = (value) => value.toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 24);
    const perAvatar = [base, part(uid), part(id)].join('-').slice(0, 45);
    const namespace = uid + '_' + id;
    for (const name of new Set([perAvatar, base, process.env.PINECONE_INDEX || 'sunriza',
        process.env.PINECONE_GLOBAL_INDEX || 'sunriza26-avatar-data'])) {
        if (!indexes.has(name))
            continue;
        const index = pinecone.index(name);
        if ((_a = (await index.describeIndexStats()).namespaces) === null || _a === void 0 ? void 0 : _a[namespace]) {
            await index.namespace(namespace).deleteAll();
        }
    }
}
exports.deleteOwnedAvatar = (0, https_1.onCall)({
    region: 'us-central1', timeoutSeconds: 540, secrets: ['PINECONE_API_KEY'],
}, async ({ auth, data }) => {
    const id = data === null || data === void 0 ? void 0 : data.avatarId, uid = auth === null || auth === void 0 ? void 0 : auth.uid;
    if (!uid)
        throw new https_1.HttpsError('unauthenticated', 'Sign in first.');
    if (!(0, mediaPricing_1.validMediaId)(id))
        throw new https_1.HttpsError('invalid-argument', 'Invalid avatar.');
    return eraseOwnedAvatar(uid, id);
});
async function removeChatMemory(uid, id) {
    var _a;
    const pc = new pinecone_1.Pinecone({ apiKey: process.env.PINECONE_API_KEY });
    await removeMemory(uid, id, pc, new Set((_a = (await pc.listIndexes()).indexes) === null || _a === void 0 ? void 0 : _a.map(index => index.name)));
}
async function eraseOwnedAvatar(uid, id, options = {}) {
    var _a, _b, _c;
    const db = admin.firestore();
    const root = db.collection('avatars').doc(id);
    const done = await db.runTransaction(async (tx) => {
        const current = await tx.get(root);
        if (!current.get('userId') && current.get('deletionReceipt') === (0, mediaPricing_1.mediaKey)([uid, id]))
            return true;
        if (!current.exists || current.get('userId') !== uid)
            throw new https_1.HttpsError('permission-denied', 'Owner required.');
        tx.update(root, { deleting: true, isPublic: false });
        return false;
    });
    if (done)
        return { deleted: true };
    await protectPurchases(db, id, uid);
    const chats = db.collection('avatarUserChats');
    const users = new Set([uid]);
    const [camel, snake, messages, facts] = await Promise.all([
        chats.where('avatarId', '==', id).get(), chats.where('avatar_id', '==', id).get(),
        db.collectionGroup('messages').where('avatar_id', '==', id).select('user_id').get(),
        db.collection('avatarFactsQueue').where('avatar_id', '==', id).get(),
    ]);
    for (const chat of [...camel.docs, ...snake.docs]) {
        const user = (_a = chat.get('userId')) !== null && _a !== void 0 ? _a : chat.get('user_id');
        if ((0, mediaPricing_1.validMediaId)(user) && chat.id === user + '_' + id)
            users.add(user);
    }
    for (const msg of messages.docs) {
        const user = msg.get('user_id');
        if ((0, mediaPricing_1.validMediaId)(user) && ((_b = msg.ref.parent.parent) === null || _b === void 0 ? void 0 : _b.path) === chats.path + '/' + user + '_' + id)
            users.add(user);
    }
    for (const fact of facts.docs) {
        const user = fact.get('user_id');
        if ((0, mediaPricing_1.validMediaId)(user))
            users.add(user);
    }
    const pc = new pinecone_1.Pinecone({ apiKey: process.env.PINECONE_API_KEY });
    const indexes = new Set((_c = (await pc.listIndexes()).indexes) === null || _c === void 0 ? void 0 : _c.map(index => index.name));
    for (const user of users) {
        await removeMemory(user, id, pc, indexes);
        const privateState = db.collection('users').doc(user).collection('avatars').doc(id);
        if (user === uid)
            await db.recursiveDelete(privateState);
        else {
            for (const name of ['dailySummaries', 'heroHighlights']) {
                await db.recursiveDelete(privateState.collection(name));
            }
        }
        // Keep the discoverable conversation until its other private data is gone.
        await db.recursiveDelete(chats.doc(user + '_' + id));
    }
    for (const fact of facts.docs)
        await fact.ref.delete();
    for (const collection of await root.listCollections()) {
        // Account erasure leaves discussions under the inaccessible avatar marker.
        // An explicitly requested avatar deletion still removes the entire tree.
        if (options.retainComments && collection.id === 'community') {
            for (const feed of await collection.listDocuments()) {
                await db.recursiveDelete(feed.collection('viewers'));
            }
        }
        else if (options.retainComments && collection.id === 'commentReports') {
            for (const report of (await collection.select('kind').get()).docs) {
                if (report.get('kind') !== 'text')
                    await db.recursiveDelete(report.ref);
            }
        }
        else
            await db.recursiveDelete(collection);
    }
    const bucket = admin.storage().bucket();
    await bucket.deleteFiles({ prefix: 'avatars/' + id + '/' });
    await Promise.all(['fanMedia/', 'fanUploads/'].map(prefix => bucket.deleteFiles({ prefix: prefix + id + '/' })));
    // A minimal marker prevents a late retry or legacy mapping from claiming this ID.
    await root.set({ deletionReceipt: (0, mediaPricing_1.mediaKey)([uid, id]) });
    return { deleted: true };
}
//# sourceMappingURL=avatarDeletion.js.map