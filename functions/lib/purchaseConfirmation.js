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
exports.retryPurchaseConfirmations = exports.sendPurchaseConfirmation = exports.confirmationId = void 0;
exports.confirmedOrderAddress = confirmedOrderAddress;
exports.purchaseContract = purchaseContract;
exports.confirmedTerms = confirmedTerms;
exports.queueCartConfirmation = queueCartConfirmation;
exports.queueSingleConfirmation = queueSingleConfirmation;
exports.queueTimelineBookingConfirmation = queueTimelineBookingConfirmation;
exports.confirmationMessage = confirmationMessage;
exports.deliverConfirmation = deliverConfirmation;
const admin = __importStar(require("firebase-admin"));
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const firestore_1 = require("firebase-functions/v2/firestore");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const params_1 = require("firebase-functions/params");
const logger_1 = require("firebase-functions/logger");
const invoiceBasis_1 = require("./invoiceBasis");
const queue = 'purchaseConfirmationMail';
const mailSecret = (0, params_1.defineSecret)('BREVO_API_KEY');
const senderEmail = 'struppihauau@gmail.com';
const leaseMs = 120000;
// Allow time for the network request inside Brevo's deduplication window.
const retryWindow = 14 * 60000;
const hash = (value) => (0, node_crypto_1.createHash)('sha256').update(value).digest('hex');
const clean = (value) => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]+/g, ' ').trim() : '';
const address = (v) => typeof v === 'string' && v.length <= 254 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v) ? v : undefined;
function confirmedOrderAddress(token) {
    return (token === null || token === void 0 ? void 0 : token.email_verified) === true ? address(token.email) : undefined;
}
let publishedTerms;
function purchaseContract(orderEmail) {
    if (!publishedTerms) {
        const terms = (0, node_fs_1.readFileSync)((0, node_path_1.join)(__dirname, '../purchase-terms.txt'), 'utf8');
        publishedTerms = { terms, sha256: hash(terms) };
    }
    return { ...publishedTerms, ...(orderEmail && { orderEmail }) };
}
function enqueue(tx, ref, confirmation) {
    if (confirmation.total <= 0)
        return;
    tx.create(ref.firestore.collection(queue).doc((0, exports.confirmationId)(ref)), { state: 'pending', nextAttemptAt: Date.now(), attempts: 0, confirmation });
}
const confirmationId = (ref) => hash(ref.path);
exports.confirmationId = confirmationId;
async function confirmedTerms(id) {
    if (!/^[a-f0-9]{64}$/.test(id))
        throw Error('Ungültiger Bestellbeleg.');
    const contract = (await admin.firestore().collection(queue).doc(id).get()).get('confirmation.contract');
    if (!contract || hash(contract.terms) !== contract.sha256)
        throw Error('Vertragsfassung der Bestellung fehlt.');
    return contract.terms;
}
function queueCartConfirmation(tx, ref, cart, paidAt, checkoutEmail) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
    if (!cart.total || cart.basketId && !cart.platformPrice)
        return;
    const entries = [], bundles = new Map();
    const parties = new Map();
    for (const line of cart.lines)
        if ((_a = line.consent) === null || _a === void 0 ? void 0 : _a.seller)
            parties.set(line.sellerId, line.consent.seller);
    for (const line of cart.lines) {
        if (line.bundle && line.bundle.index > 0) {
            (_c = (_b = bundles.get(line.bundle.inputIndex)) === null || _b === void 0 ? void 0 : _b.members) === null || _c === void 0 ? void 0 : _c.push(line.mediaName);
            continue;
        }
        const item = { title: (_e = (_d = line.bundle) === null || _d === void 0 ? void 0 : _d.title) !== null && _e !== void 0 ? _e : line.mediaName, amount: line.unit, sellerId: line.sellerId, seller: (_h = (_g = (_f = line.consent) === null || _f === void 0 ? void 0 : _f.seller) !== null && _g !== void 0 ? _g : parties.get(line.sellerId)) !== null && _h !== void 0 ? _h : { name: line.publicName || line.sellerId } };
        if (line.consent)
            item.consent = { text: line.consent.text, at: line.consent.acceptedAt.toMillis() };
        if (line.bundle) {
            item.members = [line.mediaName];
            bundles.set(line.bundle.inputIndex, item);
        }
        entries.push(item);
    }
    const email = address(checkoutEmail);
    const orderedAt = (_k = (_j = cart.createdAt) === null || _j === void 0 ? void 0 : _j.toMillis) === null || _k === void 0 ? void 0 : _k.call(_j);
    enqueue(tx, ref, { order: ref.id, paidAt, ...(Number.isSafeInteger(orderedAt) && { orderedAt }), method: cart.method, currency: cart.currency, total: cart.total, entries, uid: (_l = cart.uid) !== null && _l !== void 0 ? _l : null,
        ...(cart.contractSnapshot && { contract: cart.contractSnapshot }), ...(email && { checkoutEmail: email }) });
}
function queueSingleConfirmation(tx, ref, uid, invoice, method, title, contract, delivery, checkoutEmail) {
    if (!invoice.totalCents)
        return;
    const consent = invoice.deliveryConsent;
    const total = method === 'stripe' && invoice.currency === 'JPY' ? invoice.totalCents / 100 : invoice.totalCents;
    const item = { seller: invoice.seller, title, amount: total, ...(consent && { consent: { text: consent.text, at: consent.acceptedMs } }) };
    const email = address(checkoutEmail);
    enqueue(tx, ref, { order: invoice.invoiceNumber, uid, paidAt: invoice.dateMs, method, currency: invoice.currency, total, entries: [item], ...(contract && { contract }), ...(delivery && { delivery }), ...(email && { checkoutEmail: email }) });
}
function queueTimelineBookingConfirmation(tx, ref, uid, total, track, paidAt, contract) {
    const title = 'Timeline-Werbung · 1.000 Einblendungen · ' + track + ' · Paketpreis ' + (total / 100).toFixed(2) + ' EUR';
    const consent = { text: 'Ich akzeptiere die AGB und beauftrage den sofortigen Start der Werbung.', at: paidAt };
    enqueue(tx, ref, { order: ref.id, uid, orderedAt: paidAt, paidAt, method: 'credits', currency: 'EUR', total, contract,
        entries: [{ seller: (0, invoiceBasis_1.company)(), title, amount: total, consent }] });
}
function confirmationMessage(c, to, from) {
    var _a, _b, _c;
    const currency = c.currency.toUpperCase(), formatter = new Intl.NumberFormat('de-DE', { style: 'currency', currency });
    const amount = (value) => c.method === 'credits' ? value + ' Credits' : formatter.format(value / (currency === 'JPY' ? 1 : 100));
    const date = (ms) => new Date(ms).toISOString();
    const consentTimes = c.entries.flatMap(e => e.consent ? [e.consent.at] : []);
    const orderedAt = (_a = c.orderedAt) !== null && _a !== void 0 ? _a : (consentTimes.length ? Math.min(...consentTimes) : undefined);
    const lines = ['Kaufbestätigung ' + c.order, ...(orderedAt !== undefined ? ['Bestellzeitpunkt (UTC): ' + date(orderedAt)] : []),
        'Zahlung bestätigt (UTC): ' + date(c.paidAt), 'Gesamtbetrag: ' + amount(c.total), ''];
    const sellers = new Map();
    for (const entry of c.entries) {
        const key = (_b = entry.sellerId) !== null && _b !== void 0 ? _b : JSON.stringify(entry.seller);
        const group = (_c = sellers.get(key)) !== null && _c !== void 0 ? _c : [];
        group.push(entry);
        sellers.set(key, group);
    }
    for (const entries of sellers.values()) {
        const s = entries[0].seller;
        lines.push('Verkäufer: ' + clean(s.name), ...[s.street, [s.postalCode, s.city, s.country].filter(Boolean).join(' '), s.email, s.phone, s.register].filter(Boolean).map(clean));
        for (const entry of entries) {
            lines.push(clean(entry.title) + ' — ' + amount(entry.amount));
            if (entry.members)
                for (const member of entry.members)
                    lines.push('  • ' + clean(member));
        }
        const declarations = new Set(entries.filter(e => e.consent).map(e => 'Am ' + date(e.consent.at) + ' (UTC) bestätigt: ' + clean(e.consent.text)));
        lines.push(...declarations, '');
    }
    if (c.delivery)
        lines.push('Dein White Label: ' + c.delivery.download, 'Deine Rechnung findest du im Anhang. Titel, Künstler und offizieller Download stehen ab dem VÖ-Termin unter Momente → GHOST REVEAL bereit.', '');
    if (c.contract)
        lines.push('Vertragsbedingungen bei der Bestellung', c.contract.terms);
    return { from, to, subject: 'hauau – Kaufbestätigung ' + c.order, text: lines.join('\n') };
}
function provider() {
    if (process.env.FUNCTIONS_EMULATOR === 'true' || process.env.FIRESTORE_EMULATOR_HOST) {
        return { from: 'simulation@hauau.invalid', simulation: true, async send(id) { return 'simulation_' + id; } };
    }
    const apiKey = mailSecret.value();
    if (!apiKey)
        throw Error('Brevo-Schlüssel fehlt.');
    return { from: senderEmail, async send(_id, message, idempotencyKey, attachment) {
            const response = await fetch('https://api.brevo.com/v3/smtp/email', {
                method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
                headers: { 'api-key': apiKey, 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify({
                    sender: { name: 'hauau', email: message.from }, replyTo: { email: message.from }, to: [{ email: message.to }],
                    subject: message.subject, textContent: message.text, headers: { IdempotencyKey: idempotencyKey }, ...(attachment && { attachment: [attachment] }),
                }),
            });
            if (!response.ok) {
                (0, logger_1.warn)('Brevo hat die Kaufbestätigung abgelehnt.', { httpStatus: response.status });
                throw Error('Mailprovider HTTP ' + response.status);
            }
            const data = await response.json();
            if (typeof data.messageId !== 'string' || !data.messageId)
                throw Error('Brevo ohne Versandbeleg.');
            return data.messageId;
        } };
}
async function deliverConfirmation(ref, transport) {
    var _a, _b;
    const db = ref.firestore, now = Date.now();
    const claimed = await db.runTransaction(async (tx) => {
        var _a, _b;
        const doc = await tx.get(ref), job = doc.data();
        if (!job || !['pending', 'sending'].includes(job.state) || job.nextAttemptAt > now)
            return;
        if ((job.firstDispatchAt || job.message) && !job.brevoIdempotencyKey) {
            // An earlier transport may already have accepted this order.
            tx.update(ref, { state: 'review', reason: 'previous_provider_dispatch', nextAttemptAt: admin.firestore.FieldValue.delete() });
            return;
        }
        if (job.firstDispatchAt && job.firstDispatchAt + retryWindow <= now) {
            tx.update(ref, { state: 'review', reason: 'provider_idempotency_window', nextAttemptAt: admin.firestore.FieldValue.delete() });
            return;
        }
        // Cover crashes during recipient lookup or preparation of an attachment.
        // Keep this separate from the provider's window after a possible delivery.
        if (!job.firstDispatchAt && job.preparationStartedAt != null && job.preparationStartedAt + retryWindow <= now) {
            tx.update(ref, { state: 'review', reason: 'preparation_failed', nextAttemptAt: admin.firestore.FieldValue.delete() });
            return;
        }
        const attempts = job.attempts + 1;
        const idempotencyKey = (_a = job.brevoIdempotencyKey) !== null && _a !== void 0 ? _a : (0, node_crypto_1.randomUUID)();
        tx.update(ref, { state: 'sending', attempts, brevoIdempotencyKey: idempotencyKey, nextAttemptAt: now + leaseMs,
            preparationStartedAt: (_b = job.preparationStartedAt) !== null && _b !== void 0 ? _b : now });
        return { confirmation: job.confirmation, message: job.message, attempts, idempotencyKey, firstDispatchAt: job.firstDispatchAt };
    });
    if (!claimed)
        return;
    try {
        const adapter = transport !== null && transport !== void 0 ? transport : provider();
        let message = claimed.message;
        if (!message) {
            const { confirmation } = claimed;
            const recipient = (_b = (confirmation.uid ? address((_a = confirmation.contract) === null || _a === void 0 ? void 0 : _a.orderEmail) : undefined)) !== null && _b !== void 0 ? _b : address(confirmation.checkoutEmail);
            const user = confirmation.uid && !recipient ? await admin.auth().getUser(confirmation.uid) : null;
            const email = recipient !== null && recipient !== void 0 ? recipient : ((user === null || user === void 0 ? void 0 : user.emailVerified) && !user.disabled ? address(user.email) : undefined);
            if (!email)
                throw Error('Verifizierte Bestelladresse fehlt.');
            message = confirmationMessage(confirmation, email, adapter.from);
        }
        let attachment;
        const order = claimed.confirmation;
        if (order.delivery && order.uid) {
            const { ensurePurchaseInvoice } = await Promise.resolve().then(() => __importStar(require('./invoiceGenerator')));
            const invoice = await ensurePurchaseInvoice(order.uid, order.delivery.invoiceTransaction);
            const [pdf] = await admin.storage().bucket().file(invoice.invoicePdfPath).download();
            attachment = { name: invoice.invoiceNumber + '.pdf', content: pdf.toString('base64') };
        }
        const frozen = message;
        const ready = await db.runTransaction(async (tx) => {
            var _a;
            const job = (await tx.get(ref)).data();
            if ((job === null || job === void 0 ? void 0 : job.state) !== 'sending' || job.attempts !== claimed.attempts)
                return false;
            if (job.firstDispatchAt && Date.now() >= job.firstDispatchAt + retryWindow) {
                tx.update(ref, { state: 'review', reason: 'provider_idempotency_window', nextAttemptAt: admin.firestore.FieldValue.delete() });
                return false;
            }
            tx.update(ref, { message: frozen, firstDispatchAt: (_a = job.firstDispatchAt) !== null && _a !== void 0 ? _a : Date.now() });
            return true;
        });
        if (!ready)
            return;
        const id = await adapter.send(ref.id, message, claimed.idempotencyKey, attachment);
        await db.runTransaction(async (tx) => {
            const job = (await tx.get(ref)).data();
            if ((job === null || job === void 0 ? void 0 : job.state) !== 'sending' || job.attempts !== claimed.attempts)
                return;
            tx.update(ref, { state: adapter.simulation ? 'simulated' : 'accepted', providerId: id, acceptedAt: admin.firestore.FieldValue.serverTimestamp(), nextAttemptAt: admin.firestore.FieldValue.delete() });
        });
    }
    catch (_c) {
        await db.runTransaction(async (tx) => {
            const job = (await tx.get(ref)).data();
            if ((job === null || job === void 0 ? void 0 : job.state) !== 'sending' || job.attempts !== claimed.attempts)
                return;
            tx.update(ref, { state: 'pending', nextAttemptAt: Date.now() + Math.min(3600000, 15000 * 2 ** Math.min(claimed.attempts, 8)) });
        });
    }
}
exports.sendPurchaseConfirmation = (0, firestore_1.onDocumentCreated)({ document: queue + '/{id}', region: 'us-central1', secrets: [mailSecret] }, async (event) => {
    if (event.data)
        await deliverConfirmation(event.data.ref);
});
exports.retryPurchaseConfirmations = (0, scheduler_1.onSchedule)({ schedule: 'every 5 minutes', region: 'us-central1', secrets: [mailSecret], maxInstances: 1, timeoutSeconds: 300 }, async () => {
    const deadline = Date.now() + 240000;
    const due = await admin.firestore().collection(queue).where('nextAttemptAt', '<=', Date.now()).orderBy('nextAttemptAt').limit(50).get();
    for (const doc of due.docs) {
        if (Date.now() >= deadline)
            break;
        await deliverConfirmation(doc.ref);
    }
});
//# sourceMappingURL=purchaseConfirmation.js.map