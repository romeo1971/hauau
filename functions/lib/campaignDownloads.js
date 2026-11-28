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
exports.campaignMediaDownload = void 0;
exports.campaignFile = campaignFile;
const admin = __importStar(require("firebase-admin"));
const functions = __importStar(require("firebase-functions/v1"));
const crypto_1 = require("crypto");
const chunkSize = 1024 * 1024;
const invalid = () => new functions.https.HttpsError('permission-denied', 'Download für dieses Konto nicht verfügbar.');
async function campaignFile(uid, data) {
    var _a;
    if (!/^[a-f0-9]{64}$/.test(data.order) || !Number.isInteger(data.index) || data.index < 0 || data.index > 3)
        throw invalid();
    const db = admin.firestore(), order = db.collection('campaignMediaOrders').doc(data.order);
    const delivery = order.collection('downloads').doc(String(data.index));
    const stored = await order.get(), line = (_a = stored.data()) === null || _a === void 0 ? void 0 : _a.lines[data.index];
    if (stored.get('state') !== 'paid' || stored.get('claimedBy') !== uid || !line)
        throw invalid();
    const file = admin.storage().bucket().file('protectedMediaCheckout/' + line.stage + '/original');
    if (data.action === 'begin') {
        const [meta] = await file.getMetadata();
        const size = Number(meta.size), generation = String(meta.generation);
        if (!Number.isSafeInteger(size) || size < 0 || !meta.generation)
            throw invalid();
        return db.runTransaction(async (tx) => {
            const previous = (await tx.get(delivery)).data();
            const count = (previous === null || previous === void 0 ? void 0 : previous.count) || 0;
            if (count >= 5)
                throw new functions.https.HttpsError('resource-exhausted', 'Downloadlimit erreicht.');
            const attempt = (0, crypto_1.randomUUID)();
            tx.set(delivery, { uid, count, attempt, generation, size, next: 0, expires: Date.now() + 3600000, completed: false });
            return { attempt, size, chunkSize, name: line.mediaName, mime: String(meta.contentType || 'application/octet-stream') };
        });
    }
    const assertActive = (d) => {
        if (!d || d.attempt !== data.attempt || d.expires < Date.now())
            throw invalid();
        return d;
    };
    const d = assertActive((await delivery.get()).data());
    if (data.action === 'finish') {
        const [meta] = await file.getMetadata();
        if (String(meta.generation) !== d.generation || !meta.crc32c || meta.crc32c !== data.crc32c)
            throw invalid();
        return db.runTransaction(async (tx) => {
            const state = assertActive((await tx.get(delivery)).data());
            if (state.next !== state.size)
                throw invalid();
            if (!state.completed) {
                const moment = db.doc('users/' + uid + '/moments/' + data.order + '_' + data.index), exists = await tx.get(moment);
                tx.update(delivery, { completed: true, count: state.count + 1 });
                tx.create(delivery.collection('receipts').doc(state.attempt), { uid, bytes: state.size, generation: state.generation,
                    crc32c: meta.crc32c, receivedAt: admin.firestore.FieldValue.serverTimestamp() });
                if (exists.exists)
                    tx.update(moment, { downloadCount: state.count + 1 });
            }
            return { ok: true };
        });
    }
    const offset = data.offset;
    if (data.action !== 'chunk' || d.completed || !Number.isSafeInteger(offset) || offset < 0 || offset >= d.size || offset % chunkSize ||
        (offset !== d.next && Math.min(offset + chunkSize, d.size) !== d.next))
        throw invalid();
    const end = Math.min(d.size, offset + chunkSize);
    const [bytes] = await file.bucket.file(file.name, { generation: d.generation }).download({ start: offset, end: end - 1, validation: false });
    if (bytes.length !== end - offset)
        throw Error('Unvollständiger Download.');
    await db.runTransaction(async (tx) => {
        const state = assertActive((await tx.get(delivery)).data());
        if (state.completed || state.next !== offset && state.next !== end)
            throw invalid();
        if (state.next === offset)
            tx.update(delivery, { next: end, expires: Date.now() + 3600000 });
    });
    return { bytes: bytes.toString('base64') };
}
exports.campaignMediaDownload = functions.https.onCall((data, ctx) => {
    if (!ctx.auth)
        throw invalid();
    return campaignFile(ctx.auth.uid, data);
});
//# sourceMappingURL=campaignDownloads.js.map