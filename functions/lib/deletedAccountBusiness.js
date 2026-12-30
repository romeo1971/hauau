"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readDeletedAccountBusiness = readDeletedAccountBusiness;
exports.resolveDeletedAccountBusiness = resolveDeletedAccountBusiness;
const firestore_1 = require("firebase-admin/firestore");
const mediaPricing_1 = require("./mediaPricing");
// The year of the receipt controls the deadline, never the date of erasure,
// a repeated repair or the date of the other party's last transaction.
const yearInBerlin = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Berlin', year: 'numeric' });
const year = (ms) => Number(yearInBerlin.format(ms));
// Midnight on January 1st in Berlin is 23:00 UTC on December 31st.
const firstOfYear = (y) => Date.UTC(y, 0, 1) - 3600000;
function text(value, limit) {
    if (typeof value !== 'string' || value.length > limit || /[\u0000-\u001f\u007f]/.test(value))
        return;
    return value.trim() || undefined;
}
// Only project the party named in the immutable receipt. In particular,
// invoiceBasis uses the UID as a placeholder when the buyer has no name.
function contact(party, uid) {
    const name = text(party === null || party === void 0 ? void 0 : party.name, 150), email = text(party === null || party === void 0 ? void 0 : party.email, 254), phone = text(party === null || party === void 0 ? void 0 : party.phone, 50);
    return {
        ...(name && name !== uid && { name }),
        ...(email && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) && { email }),
        ...(phone && /^\+?[0-9 ()/.-]{4,50}$/.test(phone) && /\d/.test(phone) && { phone }),
    };
}
function positive(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
const purchases = ['credit_purchase', 'media_purchase', 'credit_spent'];
const invoiceFields = ['type', 'status', 'userId', 'amount', 'invoiceNumber', 'invoiceBasis.invoiceNumber',
    'invoiceBasis.dateMs', 'invoiceBasis.totalCents'];
const buyerFields = ['invoiceBasis.buyer.name', 'invoiceBasis.buyer.email', 'invoiceBasis.buyer.phone'];
const saleFields = ['status', 'sellerId', 'buyerId', 'transactionId', 'createdAt', 'grossCents', 'method',
    'transferId', 'credits', 'creditUnit'];
const sellerFields = ['avatarId', 'mediaId'];
function paidInvoice(row, uid) {
    const basis = row.invoiceBasis;
    if (row.userId !== uid || row.status !== 'completed' || !purchases.includes(row.type) ||
        !positive(row.amount) || row.amount !== (basis === null || basis === void 0 ? void 0 : basis.totalCents) || !positive(basis.dateMs) ||
        !(0, mediaPricing_1.validMediaId)(row.invoiceNumber) || row.invoiceNumber !== basis.invoiceNumber)
        return;
    return basis;
}
// A sales row has no personal fields. Resolve the matching seller on the
// paid cart line or single purchase, never the buyer or the invoice issuer.
async function sellerContact(profile, sale, from, now) {
    var _a, _b, _c, _d;
    const db = profile.firestore, uid = profile.id;
    if (!(0, mediaPricing_1.validMediaId)(sale.avatarId) || !(0, mediaPricing_1.validMediaId)(sale.mediaId))
        return {};
    const cart = /^([a-f0-9]{64})_(0|[1-9]\d*)$/.exec(sale.transactionId);
    if (cart) {
        const [order] = await db.getAll(db.collection('campaignMediaOrders').doc(cart[1]), { fieldMask: ['state', 'paidAt', 'method', 'uid', 'claimedBy', 'lines'] });
        const lines = order.get('lines'), line = Array.isArray(lines) ? lines[Number(cart[2])] : undefined;
        // A guest may claim a paid order later. That must not change its seller.
        const purchaser = order.get('uid'), claimed = order.get('claimedBy'), paidAt = order.get('paidAt');
        const guest = !purchaser && sale.buyerId === 'guest_' + cart[1];
        if (order.get('state') !== 'paid' || order.get('method') !== sale.method ||
            !positive(paidAt) || paidAt < from || paidAt > now ||
            (!guest && ((purchaser || claimed) !== sale.buyerId || (claimed && claimed !== sale.buyerId))) ||
            (line === null || line === void 0 ? void 0 : line.sellerId) !== uid || line.avatarId !== sale.avatarId ||
            ((_b = (_a = line.bundle) === null || _a === void 0 ? void 0 : _a.id) !== null && _b !== void 0 ? _b : line.mediaId) !== sale.mediaId || !positive(line.unit))
            return {};
        return contact((_c = line.consent) === null || _c === void 0 ? void 0 : _c.seller, uid);
    }
    const transaction = db.collection('users').doc(sale.buyerId).collection('transactions').doc(sale.transactionId);
    const [purchase] = await db.getAll(transaction, { fieldMask: [...invoiceFields, 'sellerId', 'avatarId', 'mediaId',
            'stripeSessionId', 'deliveryConsent.seller.name', 'deliveryConsent.seller.email', 'deliveryConsent.seller.phone'] });
    const row = purchase.data(), invoice = row && paidInvoice(row, sale.buyerId);
    // A delayed payout cannot extend the lifetime of an older contact source.
    if (!row || !invoice || invoice.dateMs < from || invoice.dateMs > now ||
        row.avatarId !== sale.avatarId || row.mediaId !== sale.mediaId)
        return {};
    // Single card checkouts store the seller ID on the sale and use the same
    // Stripe session as both document keys. Credit purchases name both parties.
    if (sale.method === 'stripe') {
        if (row.type !== 'media_purchase' || row.stripeSessionId !== sale.transactionId ||
            (row.sellerId != null && row.sellerId !== uid))
            return {};
    }
    else if (row.type !== 'credit_spent' || row.sellerId !== uid)
        return {};
    return contact((_d = row.deliveryConsent) === null || _d === void 0 ? void 0 : _d.seller, uid);
}
function windowFor(profile, now) {
    if (profile.parent.path !== 'users' || profile.id === 'global' || !positive(now))
        throw Error('Invalid business lookup');
    return { from: firstOfYear(year(now) - 8), now };
}
async function evidence(profile, doc, { from, now }, contacts) {
    const uid = profile.id, row = doc.data();
    if (!row)
        return;
    const collection = doc.ref.parent.id, role = collection === 'transactions' ? 'buyer' : 'seller';
    let transactionAtMs;
    if (role === 'buyer') {
        const invoice = paidInvoice(row, uid);
        if (!invoice)
            return;
        transactionAtMs = invoice.dateMs;
    }
    else {
        if (row.status !== 'completed' || row.sellerId !== uid || row.buyerId === uid ||
            !(0, mediaPricing_1.validMediaId)(row.buyerId) || !(0, mediaPricing_1.validMediaId)(row.transactionId) || !(row.createdAt instanceof firestore_1.Timestamp))
            return;
        const sale = doc.id === row.transactionId && positive(row.grossCents) && ['stripe', 'credits'].includes(row.method);
        // Historical paid-out credit sales used a distinct transfer receipt.
        const transfer = row.creditUnit === 'cent' && positive(row.credits) && (0, mediaPricing_1.validMediaId)(row.transferId) &&
            doc.id === 'credit-payout-' + (0, mediaPricing_1.mediaKey)([row.buyerId, row.transactionId]);
        if (!sale && !transfer)
            return;
        transactionAtMs = Math.floor(row.createdAt.toMillis());
    }
    if (transactionAtMs < from || transactionAtMs > now)
        return;
    const party = !contacts ? {} : role === 'buyer' ? contact(row.invoiceBasis.buyer, uid) : await sellerContact(profile, row, from, now);
    return { role, reference: collection + '/' + doc.id, transactionAtMs, expiresAtMs: firstOfYear(year(transactionAtMs) + 9), ...party };
}
async function latest(profile, collection, range, contacts) {
    const buyer = collection === 'transactions', { from, now } = range;
    const date = buyer ? 'invoiceBasis.dateMs' : 'createdAt';
    const fields = buyer ? [...invoiceFields, ...(contacts ? buyerFields : [])] : [...saleFields, ...(contacts ? sellerFields : [])];
    const query = profile.collection(collection)
        .where(date, '>=', buyer ? from : firestore_1.Timestamp.fromMillis(from))
        .where(date, '<', buyer ? now + 1 : firestore_1.Timestamp.fromMillis(now + 1))
        .orderBy(date, 'desc').select(...fields);
    // Skip free, unfinished or mismatched rows without loading the complete ledger.
    let page = query;
    for (;;) {
        const rows = await page.limit(16).get();
        for (const doc of rows.docs) {
            const entry = await evidence(profile, doc, range, contacts);
            if (entry)
                return entry;
        }
        if (rows.size < 16)
            return;
        page = query.startAfter(rows.docs[rows.size - 1]);
    }
}
// Server-only, read-only. Receipts outlive their parent profile document.
async function readDeletedAccountBusiness(profile, nowMs, contacts = true) {
    const range = windowFor(profile, nowMs);
    const rows = await Promise.all([latest(profile, 'transactions', range, contacts), latest(profile, 'sales', range, contacts)]);
    return rows.filter((entry) => !!entry);
}
// Resolve only the saved, relative receipt numbers. A missing or expired
// receipt cannot redirect a lookup to another bill, role or account.
async function resolveDeletedAccountBusiness(profile, references, nowMs) {
    const range = windowFor(profile, nowMs);
    if (!Array.isArray(references) || !references.length || references.length > 2)
        return [];
    const refs = new Map();
    for (const reference of references) {
        if (typeof reference !== 'string')
            return [];
        const [collection, id, ...rest] = reference.split('/');
        if (rest.length || !['transactions', 'sales'].includes(collection) || refs.has(collection) || !(0, mediaPricing_1.validMediaId)(id))
            return [];
        refs.set(collection, profile.collection(collection).doc(id));
    }
    const docs = await profile.firestore.getAll(...Array.from(refs.values()), { fieldMask: [...new Set([...invoiceFields, ...buyerFields, ...saleFields, ...sellerFields])] });
    const rows = await Promise.all(docs.map(doc => evidence(profile, doc, range, true)));
    return rows.filter((entry) => !!entry);
}
//# sourceMappingURL=deletedAccountBusiness.js.map