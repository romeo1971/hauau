"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.eraseUnsoldRights = eraseUnsoldRights;
const mediaPricing_1 = require("./mediaPricing");
const rows = (query) => query.stream();
function target(avatarId, type, documentId) {
    if (!(0, mediaPricing_1.validMediaId)(avatarId) || !(0, mediaPricing_1.validMediaId)(documentId) ||
        typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(mediaPricing_1.mediaFolders, type))
        return;
    return 'avatars/' + avatarId + '/' + mediaPricing_1.mediaFolders[type] + '/' + documentId;
}
// Seller-side records also cover unclaimed guest orders and payments awaiting
// settlement. A sale can cover all files of a bundle, including zero-price lines.
async function sellerEvidence(profile) {
    var _a, _b, _c, _d, _e;
    const db = profile.firestore, uid = profile.id;
    const protectedPaths = new Set(), unclear = new Set();
    const sales = new Map();
    const hold = (avatarId) => unclear.add((0, mediaPricing_1.validMediaId)(avatarId) ? avatarId : '*');
    function protect(line) {
        const path = target(line.avatarId, line.mediaType, line.documentId);
        if (path)
            protectedPaths.add(path);
        else
            hold(line.avatarId);
    }
    function basket(lines) {
        if (!Array.isArray(lines)) {
            hold(null);
            return;
        }
        for (const line of lines) {
            if ((line === null || line === void 0 ? void 0 : line.sellerId) === uid)
                protect(line);
            else if (!(line === null || line === void 0 ? void 0 : line.sellerId))
                hold(line === null || line === void 0 ? void 0 : line.avatarId);
        }
    }
    const singles = db.collection('mediaCheckoutOrders').where('sellerId', '==', uid)
        .select('avatarId', 'mediaType', 'documentId', 'expired', 'fulfilled');
    for await (const order of rows(singles)) {
        if (order.get('expired') !== true || order.get('fulfilled') === true)
            protect(order.data());
    }
    const [seller] = await db.getAll(profile, { fieldMask: ['stripeConnectAccountId', 'stripeDirectChargeAccountId'] });
    const accounts = new Set([seller.get('stripeConnectAccountId'), seller.get('stripeDirectChargeAccountId')]);
    // Legacy orders can still settle without sellerDestinations, and a seller
    // can change Stripe accounts. Read unsettled carts once, matching the
    // original seller on each line even after the profile has been removed.
    const pending = db.collection('campaignMediaOrders').where('state', 'in', ['open', 'review'])
        .select('lines', 'sellerDestinations');
    for await (const order of rows(pending)) {
        const lines = order.get('lines'), destinations = order.get('sellerDestinations');
        if ((Array.isArray(lines) && lines.some(line => (line === null || line === void 0 ? void 0 : line.sellerId) === uid)) ||
            (Array.isArray(destinations) && destinations.some(id => (0, mediaPricing_1.validMediaId)(id) && accounts.has(id)))) {
            basket(lines);
        }
    }
    // White-label receipts point at a neutral listing. The original owner and
    // document are in the submission, not the avatar displayed to the buyer.
    const labels = db.collection('ghostSubmissions').where('sellerId', '==', uid).select('input');
    const labelSales = new Map();
    for await (const label of rows(labels)) {
        const [holders, pending] = await Promise.all([
            label.ref.collection('holders').select().limit(1).get(),
            label.ref.collection('cashReservations').where('pending', '==', true).select().limit(1).get(),
        ]);
        if (holders.empty && pending.empty)
            continue;
        const input = label.get('input');
        if (!input)
            hold(null);
        else {
            protect(input);
            labelSales.set(label.id, input.avatarId);
        }
    }
    // Current sales carry a transaction ID. Older payouts can reference the
    // buyer's debit by another ID. Match those against the buyer receipts below.
    const carts = new Map();
    for await (const sale of rows(profile.collection('sales').select('avatarId', 'transactionId', 'mediaId'))) {
        const id = sale.get('avatarId');
        if (!(0, mediaPricing_1.validMediaId)(id)) {
            hold(null);
            continue;
        }
        if (labelSales.get(sale.get('mediaId')) === id)
            continue;
        const position = /^([a-f0-9]{64})_(\d+)$/.exec(sale.id);
        if (position) {
            const positions = (_a = carts.get(position[1])) !== null && _a !== void 0 ? _a : new Map();
            positions.set(Number(position[2]), id);
            carts.set(position[1], positions);
        }
        else {
            const ids = (_b = sales.get(id)) !== null && _b !== void 0 ? _b : new Set();
            ids.add((_c = sale.get('transactionId')) !== null && _c !== void 0 ? _c : sale.id);
            sales.set(id, ids);
        }
    }
    const keys = [...carts.keys()];
    for (let i = 0; i < keys.length; i += 20) {
        const refs = keys.slice(i, i + 20).map(key => db.collection('campaignMediaOrders').doc(key));
        for (const order of await db.getAll(...refs, { fieldMask: ['lines'] })) {
            const lines = order.get('lines');
            for (const [index, id] of carts.get(order.id)) {
                if (!Array.isArray(lines) || ((_d = lines[index]) === null || _d === void 0 ? void 0 : _d.avatarId) !== id || ((_e = lines[index]) === null || _e === void 0 ? void 0 : _e.sellerId) !== uid)
                    hold(id);
            }
            if (Array.isArray(lines))
                basket(lines);
        }
    }
    return { protectedPaths, unclear, sales };
}
// Run after the account's avatars are retired and buyer copies secured. Keep
// every revision of a licensed target. A logical mediaId alone is ambiguous
// after edits or ID reuse, as is an avatar without a matching deletion marker.
async function eraseUnsoldRights(profile) {
    const db = profile.firestore, uid = profile.id;
    let evidence;
    const checked = new Set();
    async function checkAvatar(id) {
        var _a, _b, _c, _d;
        const root = await db.collection('avatars').doc(id).get();
        if (root.get('userId') || root.get('deletionReceipt') !== (0, mediaPricing_1.mediaKey)([uid, id]))
            return false;
        const { unclear, sales, protectedPaths } = evidence;
        const pending = sales.get(id);
        const receipts = db.collectionGroup('purchased_media').where('avatarId', '==', id)
            .select('transactionId', 'stripeSessionId', 'type', 'mediaType', 'documentId', 'delivery.documentId', 'delivery.mediaType');
        for await (const receipt of rows(receipts)) {
            if (((_a = receipt.ref.parent.parent) === null || _a === void 0 ? void 0 : _a.parent.path) !== 'users')
                continue;
            const type = (_c = (_b = receipt.get('type')) !== null && _b !== void 0 ? _b : receipt.get('mediaType')) !== null && _c !== void 0 ? _c : receipt.get('delivery.mediaType');
            const doc = (_d = receipt.get('documentId')) !== null && _d !== void 0 ? _d : receipt.get('delivery.documentId');
            const path = target(id, type, doc);
            if (!path || receipt.get('mediaType') && receipt.get('mediaType') !== type ||
                receipt.get('delivery.documentId') && receipt.get('delivery.documentId') !== doc ||
                receipt.get('delivery.mediaType') && receipt.get('delivery.mediaType') !== type)
                return false;
            protectedPaths.add(path);
            pending === null || pending === void 0 ? void 0 : pending.delete(receipt.get('transactionId'));
            pending === null || pending === void 0 ? void 0 : pending.delete(receipt.get('stripeSessionId'));
        }
        return !(pending === null || pending === void 0 ? void 0 : pending.size) && !unclear.has(id);
    }
    for (const [collection, owner, receiptId] of [
        ['mediaDeclarations', 'rightsUid', 'rightsReceipt'], ['musicRightsDeclarations', 'uid', 'receiptId'],
    ]) {
        let batch = db.batch(), size = 0;
        for await (const proof of rows(profile.collection(collection).select('target', owner, receiptId))) {
            if (proof.get(owner) !== uid || proof.get(receiptId) !== proof.id)
                continue;
            const path = proof.get('target');
            const match = typeof path === 'string' && /^avatars\/([^/]+)\/(images|videos|audios|documents)\/([^/]+)$/.exec(path);
            if (!match || !(0, mediaPricing_1.validMediaId)(match[1]) || !(0, mediaPricing_1.validMediaId)(match[3]))
                continue;
            evidence !== null && evidence !== void 0 ? evidence : (evidence = await sellerEvidence(profile));
            const id = match[1];
            if (evidence.unclear.has('*'))
                return;
            if (evidence.unclear.has(id))
                continue;
            if (!checked.has(id)) {
                if (!await checkAvatar(id)) {
                    evidence.unclear.add(id);
                    continue;
                }
                checked.add(id);
            }
            if (evidence.protectedPaths.has(path))
                continue;
            batch.delete(proof.ref, { lastUpdateTime: proof.updateTime });
            if (++size === 100) {
                await batch.commit();
                batch = db.batch();
                size = 0;
            }
        }
        if (size)
            await batch.commit();
    }
}
//# sourceMappingURL=accountRightsErasure.js.map