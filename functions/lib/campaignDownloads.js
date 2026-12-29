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
const mediaMusicLicense_1 = require("./mediaMusicLicense");
const crypto_1 = require("crypto");
const libraryDelivery_1 = require("./libraryDelivery");
const chunkSize = 1024 * 1024;
const invalid = () => new functions.https.HttpsError('permission-denied', 'Download für dieses Konto nicht verfügbar.');
async function campaignFile(uid, data, reserveTdm) {
    var _a, _b, _c, _d, _e;
    const erasure = admin.firestore().doc('accountErasures/' + uid);
    if ((await erasure.get()).exists)
        throw invalid();
    if (data.action === 'resolve')
        return { page: await (0, libraryDelivery_1.resolveLibraryFile)(uid, data) };
    if (!/^[a-f0-9]{64}$/.test(data.order) || !Number.isSafeInteger(data.index) || data.index < 0)
        throw invalid();
    const db = admin.firestore();
    let order = db.collection('campaignMediaOrders').doc(data.order);
    const stored = await order.get();
    const checkClaim = (cart) => {
        var _a;
        if (cart.get('state') !== 'paid' || cart.get('claimedBy') !== uid || ((_a = cart.get('revokedFileIndexes')) === null || _a === void 0 ? void 0 : _a.includes(data.index)))
            throw invalid();
    };
    let saleId = order.id + '_' + data.index, momentId = saleId;
    let licenseCountry = stored.get('licenseCountry'), licensePaidAt = stored.get('paidAt');
    let line = (_b = (_a = stored.data()) === null || _a === void 0 ? void 0 : _a.lines) === null || _b === void 0 ? void 0 : _b[data.index], source;
    if (stored.exists) {
        checkClaim(stored);
        if (!line)
            throw invalid();
    }
    else {
        order = db.collection('mediaCheckoutOrders').doc(data.order);
        const single = (await order.get()).data();
        if (!single) {
            order = db.collection('mediaLibraryDeliveries').doc(data.order);
            source = (await order.get()).data();
            if (!source || source.uid !== uid || data.index !== 0)
                throw invalid();
            momentId = source.momentId;
            saleId = (_c = source.saleId) !== null && _c !== void 0 ? _c : order.id;
            line = { mediaName: source.name, musicLicense: source.musicLicense };
        }
        else {
            if (data.index !== 0 || single.userId !== uid || single.buyerAccessRevoked || single.fulfilled !== true || single.staged !== true ||
                single.managed !== true || !single.musicLicense || single.duplicate || single.settlementReview || single.musicRefundState ||
                typeof single.sessionId !== 'string' || !single.sessionId.startsWith('cs_'))
                throw invalid();
            const payment = await db.doc('users/' + uid + '/transactions/' + single.sessionId).get();
            if (payment.get('type') !== 'media_purchase' || payment.get('status') !== 'completed' ||
                payment.get('stripeSessionId') !== single.sessionId)
                throw invalid();
            saleId = single.sessionId;
            momentId = single.sessionId;
            licenseCountry = single.licenseCountry;
            licensePaidAt = single.licensePaidAt;
            line = { stage: order.id, mediaName: single.mediaName, musicLicense: single.musicLicense };
        }
    }
    async function checkAccess(tx) {
        if ((await tx.get(erasure)).exists)
            throw invalid();
        if (stored.exists)
            checkClaim(await tx.get(order));
        else if (source) {
            if (await (0, libraryDelivery_1.libraryRevoked)(tx, uid, source))
                throw invalid();
        }
        else {
            const current = await tx.get(order);
            if (current.get('buyerAccessRevoked') || current.get('sessionId') !== saleId || current.get('userId') !== uid)
                throw invalid();
        }
    }
    const license = !source && ((_d = line.musicLicense) === null || _d === void 0 ? void 0 : _d.schema) === 'society-download-v1'
        ? (0, mediaMusicLicense_1.musicTermsForCountry)(line.musicLicense, licenseCountry, licensePaidAt) : line.musicLicense;
    if ((0, mediaMusicLicense_1.isGemaReservation)(license))
        reserveTdm === null || reserveTdm === void 0 ? void 0 : reserveTdm();
    const delivery = order.collection('downloads').doc(String(data.index));
    const file = admin.storage().bucket().file((_e = source === null || source === void 0 ? void 0 : source.path) !== null && _e !== void 0 ? _e : 'protectedMediaCheckout/' + line.stage + '/original');
    if (data.action === 'begin') {
        const [meta] = await file.getMetadata();
        const size = Number(meta.size), generation = String(meta.generation);
        if (!Number.isSafeInteger(size) || size < 0 || !meta.generation)
            throw invalid();
        if (source && (generation !== source.generation || meta.crc32c !== source.crc32c || source.md5Hash && meta.md5Hash !== source.md5Hash || size !== source.size))
            throw invalid();
        return db.runTransaction(async (tx) => {
            var _a, _b, _c;
            await checkAccess(tx);
            const previous = (await tx.get(delivery)).data();
            const count = (_b = (_a = previous === null || previous === void 0 ? void 0 : previous.count) !== null && _a !== void 0 ? _a : source === null || source === void 0 ? void 0 : source.priorCount) !== null && _b !== void 0 ? _b : 0;
            if (previous && previous.generation !== generation && !source)
                throw invalid();
            const limit = (_c = source === null || source === void 0 ? void 0 : source.maxDownloads) !== null && _c !== void 0 ? _c : 5;
            if (count >= limit)
                throw new functions.https.HttpsError('resource-exhausted', 'Downloadlimit erreicht.');
            const attempt = (0, crypto_1.randomUUID)();
            // Keep the key for the final permitted delivery on the server. An
            // interrupted client can recover it only by confirming this receipt.
            const recovery = count + 1 === limit ? { recoveryKey: (0, crypto_1.randomBytes)(32).toString('base64') } : {};
            tx.set(delivery, { uid, count, attempt, generation, size, next: 0, expires: Date.now() + 3600000, completed: false, ...recovery });
            return { attempt, size, chunkSize, name: line.mediaName, mime: String(meta.contentType || 'application/octet-stream'), ...recovery };
        });
    }
    const assertActive = (d) => {
        if (!d || d.attempt !== data.attempt || d.expires < Date.now())
            throw invalid();
        return d;
    };
    if (data.action === 'finish') {
        if (typeof data.attempt !== 'string' || !/^[a-f0-9-]{36}$/.test(data.attempt))
            throw invalid();
        const completed = delivery.collection('receipts').doc(data.attempt);
        const acknowledge = (receipt) => {
            if (receipt.get('uid') !== uid || receipt.get('crc32c') !== data.crc32c)
                throw invalid();
            const recoveryKey = receipt.get('recoveryKey');
            return { ok: true, ...(recoveryKey && { recoveryKey }) };
        };
        if ((await completed.get()).exists) {
            return db.runTransaction(async (tx) => {
                await checkAccess(tx);
                return acknowledge(await tx.get(completed));
            }, { readOnly: true });
        }
        const d = assertActive((await delivery.get()).data());
        const [meta] = await file.getMetadata();
        if (String(meta.generation) !== d.generation || !meta.crc32c || meta.crc32c !== data.crc32c)
            throw invalid();
        return db.runTransaction(async (tx) => {
            var _a, _b;
            await checkAccess(tx);
            const receipt = await tx.get(completed);
            if (receipt.exists)
                return acknowledge(receipt);
            const state = assertActive((await tx.get(delivery)).data());
            if (state.next !== state.size)
                throw invalid();
            if (!state.completed) {
                const moment = db.doc('users/' + uid + '/moments/' + momentId), exists = await tx.get(moment);
                const receipt = (source === null || source === void 0 ? void 0 : source.receiptId) ? await tx.get(db.doc('users/' + uid + '/purchased_media/' + source.receiptId)) : null;
                if (license)
                    (0, mediaMusicLicense_1.recordMusicDownload)(tx, license, saleId, state.attempt, state.size, (_a = state.issuedAt) !== null && _a !== void 0 ? _a : Date.now(), true);
                tx.update(delivery, { completed: true, count: state.count + 1 });
                tx.create(completed, { uid, order: order.id, index: data.index, saleId, momentId, name: line.mediaName,
                    path: file.name, bytes: state.size, generation: state.generation, basis: (_b = source === null || source === void 0 ? void 0 : source.basis) !== null && _b !== void 0 ? _b : 'checkout_original',
                    crc32c: meta.crc32c, ...(state.recoveryKey && { recoveryKey: state.recoveryKey }), ...(meta.md5Hash && { md5Hash: meta.md5Hash }), receivedAt: admin.firestore.FieldValue.serverTimestamp() });
                if (exists.exists)
                    tx.update(moment, { downloadCount: state.count + 1 });
                if (receipt === null || receipt === void 0 ? void 0 : receipt.exists)
                    tx.update(receipt.ref, { downloadCount: state.count + 1 });
            }
            return { ok: true, ...(state.recoveryKey && { recoveryKey: state.recoveryKey }) };
        });
    }
    const d = assertActive((await delivery.get()).data());
    const offset = data.offset;
    if (data.action !== 'chunk' || d.completed || !Number.isSafeInteger(offset) || offset < 0 || offset >= d.size || offset % chunkSize ||
        (offset !== d.next && Math.min(offset + chunkSize, d.size) !== d.next))
        throw invalid();
    const end = Math.min(d.size, offset + chunkSize);
    const [bytes] = await file.bucket.file(file.name, { generation: d.generation }).download({ start: offset, end: end - 1, validation: false });
    if (bytes.length !== end - offset)
        throw Error('Unvollständiger Download.');
    await db.runTransaction(async (tx) => {
        await checkAccess(tx);
        const state = assertActive((await tx.get(delivery)).data());
        if (state.completed || state.next !== offset && state.next !== end)
            throw invalid();
        if (state.next === offset) {
            const now = Date.now();
            const issued = !!license && end === state.size;
            if (issued)
                (0, mediaMusicLicense_1.recordMusicDownload)(tx, license, saleId, state.attempt, state.size, now, false);
            tx.update(delivery, { next: end, expires: now + 3600000, ...(issued && { issuedAt: now }) });
        }
    });
    return { bytes: bytes.toString('base64') };
}
exports.campaignMediaDownload = functions.https.onCall((data, ctx) => {
    if (!ctx.auth)
        throw invalid();
    return campaignFile(ctx.auth.uid, data, () => {
        var _a, _b;
        (_a = ctx.rawRequest.res) === null || _a === void 0 ? void 0 : _a.setHeader('TDM-Reservation', '1');
        (_b = ctx.rawRequest.res) === null || _b === void 0 ? void 0 : _b.setHeader('TDM-Policy', 'https://www.gema.de/de/w/text-and-data-mining-vorbehalt-ki');
    });
});
//# sourceMappingURL=campaignDownloads.js.map