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
exports.readPurchaseAccess = readPurchaseAccess;
exports.revokedPurchase = revokedPurchase;
exports.ownsBundle = ownsBundle;
exports.ghostAccessRevoked = ghostAccessRevoked;
const admin = __importStar(require("firebase-admin"));
// Keep receipts immutable. Only the order that granted this exact copy
// determines its withdrawal. Repeated positions have different Moment IDs.
function purchasePosition(row, momentId) {
    var _a, _b, _c, _d;
    const moment = (_b = (_a = row.momentId) !== null && _a !== void 0 ? _a : row.stripeSessionId) !== null && _b !== void 0 ? _b : momentId;
    const position = typeof moment === 'string' ? /^([a-f0-9]{64})_(\d+)$/.exec(moment) : null;
    const key = (_d = (_c = row.cartOrder) !== null && _c !== void 0 ? _c : position === null || position === void 0 ? void 0 : position[1]) !== null && _d !== void 0 ? _d : (typeof moment === 'string' && moment.startsWith('cs_') ? row.stagedOrderKey : undefined);
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key))
        return;
    if (position && position[1] === key) {
        return { path: 'campaignMediaOrders/' + key, index: Number(position[2]) };
    }
    if (typeof moment === 'string' && moment.startsWith('cs_'))
        return { path: 'mediaCheckoutOrders/' + key, session: moment };
    return;
}
// Scope the projected order data to one transaction. A receipt and its
// matching Moment can share the same order, as can all items in a cart.
const accessFields = ['sessionId', 'userId', 'buyerAccessRevoked', 'revokedFileIndexes'];
function singleSession(row, momentId) {
    var _a, _b;
    const id = (_b = (_a = row.momentId) !== null && _a !== void 0 ? _a : row.stripeSessionId) !== null && _b !== void 0 ? _b : momentId;
    return typeof id === 'string' && /^cs_[A-Za-z0-9_\-]{1,250}$/.test(id) ? id : undefined;
}
async function readPurchaseAccess(tx, rows, orders, uid) {
    const pending = new Map();
    for (const row of rows) {
        const position = purchasePosition(row, row.recordId);
        if (position && !orders.has(position.path))
            pending.set(position.path, admin.firestore().doc(position.path));
    }
    const refs = [...pending.values()];
    for (let i = 0; i < refs.length; i += 100) {
        const docs = await tx.getAll(...refs.slice(i, i + 100), { fieldMask: accessFields });
        for (const doc of docs) {
            orders.set(doc.ref.path, doc);
            if (doc.get('userId') === uid && doc.get('sessionId'))
                orders.set(doc.get('sessionId'), doc);
        }
    }
    // Old Moments have a session ID but no order key. Resolve only sessions
    // not already accounted for by a receipt, in bounded batches.
    const missing = new Set();
    for (const row of rows) {
        const session = singleSession(row, row.recordId);
        if (session && !orders.has(session))
            missing.add(session);
    }
    const ids = [...missing];
    for (let i = 0; i < ids.length; i += 30) {
        const matches = await tx.get(admin.firestore().collection('mediaCheckoutOrders')
            .where('sessionId', 'in', ids.slice(i, i + 30)).select(...accessFields));
        for (const doc of matches.docs) {
            if (doc.get('userId') !== uid)
                continue;
            if (orders.has(doc.get('sessionId')))
                throw Error('Ambiguous checkout');
            orders.set(doc.get('sessionId'), doc);
        }
    }
}
async function revokedPurchase(tx, row, momentId, orders, uid) {
    var _a, _b, _c, _d;
    const position = purchasePosition(row, momentId);
    const session = singleSession(row, momentId);
    if (session && orders)
        return ((_a = orders.get(session)) === null || _a === void 0 ? void 0 : _a.get('buyerAccessRevoked')) === true;
    if (!position) {
        if (!session || !uid)
            return false;
        const matches = await tx.get(admin.firestore().collection('mediaCheckoutOrders')
            .where('sessionId', '==', session).where('userId', '==', uid).select('buyerAccessRevoked').limit(2));
        return matches.size > 1 || ((_b = matches.docs[0]) === null || _b === void 0 ? void 0 : _b.get('buyerAccessRevoked')) === true;
    }
    const order = (_c = orders === null || orders === void 0 ? void 0 : orders.get(position.path)) !== null && _c !== void 0 ? _c : await tx.get(admin.firestore().doc(position.path));
    if (position.index !== undefined)
        return ((_d = order.get('revokedFileIndexes')) === null || _d === void 0 ? void 0 : _d.includes(position.index)) === true;
    return order.exists && (order.get('sessionId') !== position.session ||
        !!uid && order.get('userId') !== uid || order.get('buyerAccessRevoked') === true);
}
async function ownsBundle(tx, receipt) {
    if (!receipt.exists)
        return false;
    const key = receipt.get('order');
    if (typeof key !== 'string' || !/^[a-f0-9]{64}$/.test(key))
        return true;
    const cart = await tx.get(admin.firestore().doc('campaignMediaOrders/' + key));
    const revoked = cart.get('revokedFileIndexes');
    if (!(revoked === null || revoked === void 0 ? void 0 : revoked.length))
        return true;
    const lines = cart.get('lines');
    const matching = lines.flatMap((l, i) => {
        var _a, _b;
        return l.avatarId === receipt.get('avatarId') && ((_a = l.bundle) === null || _a === void 0 ? void 0 : _a.id) === receipt.get('bundleId') &&
            ((_b = l.bundle) === null || _b === void 0 ? void 0 : _b.revision) === receipt.get('revision') ? [i] : [];
    });
    return !matching.length || matching.some(i => !revoked.includes(i));
}
async function ghostAccessRevoked(tx, uid, row) {
    var _a, _b, _c;
    if (!['ghost_neutral', 'ghost_official'].includes(row.basis) && row.paymentMethod !== 'stripe')
        return false;
    let charge = row.chargeId;
    if (!charge) {
        const receipt = (_a = row.receiptId) !== null && _a !== void 0 ? _a : (_b = row.momentId) === null || _b === void 0 ? void 0 : _b.replace(/^official_/, '');
        if (typeof receipt !== 'string' || !receipt.startsWith('ghost_'))
            return false;
        const matches = await tx.get(admin.firestore().collection('ghostCashOrders').where('uid', '==', uid)
            .where('labelId', '==', receipt.slice(6)).where('state', '==', 'paid').limit(2));
        if (matches.size > 1)
            throw Error('Ambiguous GHOST payment');
        charge = (_c = matches.docs[0]) === null || _c === void 0 ? void 0 : _c.get('charge');
    }
    return !!charge && (await tx.get(admin.firestore().collection('mediaChargeSettlements').doc(charge))).get('buyerAccessRevoked') === true;
}
//# sourceMappingURL=mediaBuyerAccess.js.map