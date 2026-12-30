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
exports.ghostCreditOverview = exports.zeroGhostAmounts = void 0;
exports.ghostWallet = ghostWallet;
exports.syncGhostWallet = syncGhostWallet;
exports.prepareGhostEntry = prepareGhostEntry;
const firestore_1 = require("firebase-admin/firestore");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const mediaPricing_1 = require("./mediaPricing");
exports.zeroGhostAmounts = {
    currency: 'eur', grossCents: 0, sellerNetCents: 0, platformFeeCents: 0,
};
function ghostWallet(uid) {
    return admin.firestore().collection('ghostWallets').doc(uid);
}
const pageSize = 80;
function nextPage(collection, after) {
    const query = collection.orderBy(firestore_1.FieldPath.documentId()).limit(pageSize);
    return after ? query.startAfter(after) : query;
}
function nextCursor(page) {
    return page.size === pageSize ? page.docs[pageSize - 1].id : null;
}
// Old receipts identify the avatar even though the old balance was shared.
// The cursor and the increments commit together, including after interrupted calls.
async function syncGhostWallet(uid) {
    const root = ghostWallet(uid);
    const state = root.collection('migration').doc('byAvatar');
    const totals = state.collection('totals');
    for (;;) {
        const status = await (0, mediaPricing_1.runMediaTransaction)(root.firestore, async (tx) => {
            var _a, _b, _c;
            const [legacy, progress, erasure] = await tx.getAll(root, state, root.firestore.collection('accountErasures').doc(uid));
            if (erasure.exists)
                throw new https_1.HttpsError('permission-denied', 'Account unavailable.');
            const original = legacy.get('balance');
            const phase = (_a = progress.get('phase')) !== null && _a !== void 0 ? _a : 'scan';
            if (phase === 'done' || phase === 'review')
                return phase;
            if (!progress.exists && original == null)
                return 'done';
            if (phase === 'scan') {
                const page = await tx.get(nextPage(root.collection('entries'), progress.get('cursor')));
                const amounts = new Map();
                let sum = (_b = progress.get('sum')) !== null && _b !== void 0 ? _b : 0;
                let invalid = progress.get('invalid') === true;
                for (const row of page.docs) {
                    if (row.get('avatarScoped') === true)
                        continue;
                    const avatarId = row.get('avatarId');
                    const points = row.get('points');
                    if (!(0, mediaPricing_1.validMediaId)(avatarId) || !Number.isSafeInteger(points)) {
                        invalid = true;
                        continue;
                    }
                    const subtotal = ((_c = amounts.get(avatarId)) !== null && _c !== void 0 ? _c : 0) + points;
                    amounts.set(avatarId, subtotal);
                    sum += points;
                    if (!Number.isSafeInteger(sum) || !Number.isSafeInteger(subtotal))
                        invalid = true;
                }
                for (const [avatarId, points] of amounts) {
                    tx.set(totals.doc(avatarId), { amount: firestore_1.FieldValue.increment(points) }, { merge: true });
                }
                const cursor = nextCursor(page);
                tx.set(state, { phase: cursor ? 'scan' : 'check', cursor, sum, invalid });
                return 'more';
            }
            if (phase === 'check') {
                const negative = await tx.get(totals.where('amount', '<', 0).limit(1));
                if (!Number.isSafeInteger(original) || progress.get('invalid') ||
                    original !== progress.get('sum') || !negative.empty) {
                    tx.update(state, { phase: 'review' });
                    return 'review';
                }
                tx.update(root, { legacyBalance: original, balance: firestore_1.FieldValue.delete() });
                tx.update(state, { phase: 'apply', cursor: null });
                return 'more';
            }
            const page = await tx.get(nextPage(totals, progress.get('cursor')));
            for (const row of page.docs) {
                const amount = row.get('amount');
                if (amount > 0) {
                    tx.set(root.collection('avatars').doc(row.id), {
                        balance: firestore_1.FieldValue.increment(amount),
                    }, { merge: true });
                }
            }
            const cursor = nextCursor(page);
            tx.update(state, { phase: cursor ? 'apply' : 'done', cursor });
            return cursor ? 'more' : 'done';
        });
        if (status !== 'more')
            return status;
    }
}
exports.ghostCreditOverview = (0, https_1.onCall)({ region: 'us-central1', timeoutSeconds: 300 }, async ({ auth }) => {
    var _a;
    if (!auth || ((_a = auth.token.firebase) === null || _a === void 0 ? void 0 : _a.sign_in_provider) === 'anonymous') {
        throw new https_1.HttpsError('unauthenticated', 'Anmeldung erforderlich.');
    }
    return { status: await syncGhostWallet(auth.uid) };
});
/** The caller commits the entitlement or completed action in this same transaction. */
async function prepareGhostEntry(tx, uid, key, points, reason, source) {
    var _a;
    if (!(0, mediaPricing_1.validMediaId)(source.avatarId))
        throw new https_1.HttpsError('invalid-argument', 'Avatar required.');
    const root = ghostWallet(uid);
    const wallet = root.collection('avatars').doc(source.avatarId);
    const receipt = root.collection('entries').doc(key);
    const [account, prior, erasure] = await tx.getAll(wallet, receipt, root.firestore.collection('accountErasures').doc(uid));
    if (erasure.exists)
        throw new https_1.HttpsError('permission-denied', 'Account unavailable.');
    const balance = (_a = account.get('balance')) !== null && _a !== void 0 ? _a : 0;
    if (!Number.isSafeInteger(points) || !points || !Number.isSafeInteger(balance) || balance < 0) {
        throw new https_1.HttpsError('failed-precondition', 'Invalid Ghost Credit amount.');
    }
    if (prior.exists)
        return () => { };
    const next = balance + points;
    if (!Number.isSafeInteger(next) || next < 0) {
        throw new https_1.HttpsError('failed-precondition', 'Not enough Ghost Credits.');
    }
    return () => {
        if (next === 0)
            tx.delete(wallet);
        else
            tx.set(wallet, { balance: next }, { merge: true });
        tx.create(receipt, {
            ...source, avatarScoped: true, reason, points, ...exports.zeroGhostAmounts,
            at: firestore_1.FieldValue.serverTimestamp(),
        });
    };
}
//# sourceMappingURL=ghostWallet.js.map