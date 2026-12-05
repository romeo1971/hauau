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
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateInvoice = exports.ensureInvoiceFiles = exports.prepareMediaPurchaseConfirmation = void 0;
exports.ensurePurchaseInvoice = ensurePurchaseInvoice;
const functions = __importStar(require("firebase-functions/v1"));
const pdfkit_1 = __importDefault(require("pdfkit"));
const admin = __importStar(require("firebase-admin"));
const invoiceBasis_1 = require("./invoiceBasis");
const purchaseConfirmation_1 = require("./purchaseConfirmation");
const mediaDeletion_1 = require("./mediaDeletion");
const mediaPricing_1 = require("./mediaPricing");
async function tryDownloadBufferFromStorage(storagePath, maxBytes) {
    try {
        const bucket = admin.storage().bucket();
        const f = bucket.file(storagePath);
        const [exists] = await f.exists();
        if (!exists || (maxBytes && Number((await f.getMetadata())[0].size) > maxBytes))
            return null;
        const [buf] = await f.download();
        return Buffer.from(buf);
    }
    catch (_a) {
        return null;
    }
}
async function getLogoBuffer() {
    const pathFromEnv = (process.env.INVOICE_LOGO_GS_PATH || '').trim();
    if (pathFromEnv) {
        const b = await tryDownloadBufferFromStorage(pathFromEnv);
        if (b)
            return b;
    }
    // Fallback: Branding-Standardpfad im Default-Bucket
    return await tryDownloadBufferFromStorage('branding/hauau_logo.png');
}
// Zentrales Rendering für ein konsistentes, schönes PDF-Layout
async function renderStyledInvoice(doc, args) {
    const left = 50;
    const right = 545;
    // Headerband
    doc.save();
    const grad = doc.linearGradient(left, 110, right, 40); // bottom-left -> top-right
    grad.stop(0, '#6B7280'); // deutlich dunkler unten (HOWAREU gut lesbar)
    grad.stop(1, '#F7F7F9'); // sehr hell oben
    doc.rect(left, 40, right - left, 70).fill(grad);
    doc.fillColor('#000');
    try {
        const logo = await getLogoBuffer();
        if (logo)
            doc.image(logo, left + 10, 50, { fit: [150, 50] });
    }
    catch (_a) { }
    doc.font('Helvetica-Bold').fontSize(20).text(args.basis.confirmationOnly ? 'Kaufbestätigung' : 'Rechnung', left, 60, { width: (right - left) - 20, align: 'right' });
    doc.restore();
    // Infozeile (Rechnungsnr./Datum) rechts, Seller links
    const infoY = 130;
    doc.font('Helvetica').fontSize(11);
    doc.text('Verkäufer', left, infoY, { continued: false });
    const sellerBlock = { width: 285 };
    doc.font('Helvetica-Bold').text(args.seller.name, sellerBlock);
    if (args.seller.kind)
        doc.font('Helvetica').text(args.seller.kind === 'private' ? 'Privatverkauf' : 'Gewerblicher Verkauf', sellerBlock);
    doc.font('Helvetica');
    if (args.seller.street)
        doc.text(args.seller.street);
    const cityLine = `${args.seller.postalCode || ''} ${args.seller.city || ''}`.trim();
    if (cityLine)
        doc.text(cityLine);
    if (args.seller.country)
        doc.text(args.seller.country);
    if (args.seller.vatId)
        doc.text(`USt-IdNr.: ${args.seller.vatId}`);
    for (const value of [args.seller.phone, args.seller.email, args.seller.register])
        if (value)
            doc.text(value, sellerBlock);
    const sellerBottom = doc.y;
    doc.font('Helvetica').fontSize(11);
    const rightColX = 360;
    doc.text((args.basis.confirmationOnly ? 'Belegnummer: ' : 'Rechnungsnummer: ') + args.invoiceNumber, rightColX, infoY);
    if (args.rbr && args.rbr.length > 0) {
        doc.text(`RBR: ${args.rbr}`);
    }
    doc.text(`Datum: ${args.date.toLocaleDateString('de-DE', { timeZone: 'UTC' })}`);
    // Buyer Block
    const buyerY = Math.max(210, sellerBottom + 10, doc.y + 10);
    doc.font('Helvetica').text('Kunde', left, buyerY);
    doc.font('Helvetica-Bold').text(args.buyer.name);
    doc.font('Helvetica');
    for (const value of [args.buyer.street, [args.buyer.postalCode, args.buyer.city].filter(Boolean).join(' '), args.buyer.country, args.buyer.email])
        if (value)
            doc.text(value);
    // Optionales Media-Thumb rechts
    if (args.mediaThumb) {
        try {
            doc.image(args.mediaThumb, rightColX, buyerY - 10, { fit: [170, 120] });
        }
        catch (_b) { }
    }
    // Tabellen-Header
    const tableY = Math.max(buyerY + (args.mediaThumb ? 120 : 70), doc.y + 10);
    doc.save();
    doc.rect(left, tableY, right - left, 24).fill('#EEF0F4');
    doc.fillColor('#000').font('Helvetica-Bold').fontSize(11);
    // Spaltengeometrie so, dass Beträge rechts bündig bei numericRight enden
    const gap = 20; // weiter nach links schieben
    const numericRight = right - 10; // 535
    const totalW = 90;
    const totalX = numericRight - totalW; // 445
    const unitW = 85;
    const unitRight = totalX - gap; // 435
    const unitX = unitRight - unitW; // 350
    const qtyW = 50;
    const qtyRight = unitX - gap; // 340
    const qtyX = qtyRight - qtyW; // 290
    const descX = left + 10; // 60
    const descW = qtyX - descX - gap; // Platz bis Menge
    doc.text('Beschreibung', descX, tableY + 6, { width: descW, align: 'left' });
    doc.text('Menge', qtyX, tableY + 6, { width: qtyW, align: 'left' });
    doc.text('Einzelpreis', unitX, tableY + 6, { width: unitW, align: 'left' });
    // Header "Gesamt" näher an die Werte: rechtsbündig an numericRight
    doc.text('Gesamt', totalX, tableY + 6, { width: totalW, align: 'right' });
    doc.restore();
    // Tabellenzeilen
    let rowY = tableY + 30;
    doc.font('Helvetica').fontSize(11);
    for (const it of args.items) {
        doc.text(it.description, descX, rowY, { width: descW });
        doc.text(String(it.quantity), qtyX, rowY, { width: qtyW, align: 'left' });
        // Einzelpreis linksbündig
        doc.text(`${it.unitPrice.toFixed(2)} ${args.currency.toUpperCase()}`, unitX, rowY, { width: unitW, align: 'left' });
        doc.text(`${it.total.toFixed(2)} ${args.currency.toUpperCase()}`, totalX, rowY, { width: totalW, align: 'right' });
        rowY += 20;
        doc.moveTo(left, rowY + 2).lineTo(right, rowY + 2).lineWidth(0.5).opacity(0.08).stroke().opacity(1);
    }
    // Totals Box rechts
    const totalsY = rowY + 20;
    // Box so platzieren, dass linke Kante mit "Einzelpreis" (unitX) bündig ist
    const boxX = unitX - 12; // kleine Innenabstände
    const boxWidth = (numericRight - boxX) + 6;
    doc.save();
    doc.roundedRect(boxX, totalsY, boxWidth - 6, 86, 6).fill('#F8F9FB');
    doc.fillColor('#000').font('Helvetica').fontSize(11);
    const { netCents, vatCents, totalCents, vatPercent } = args.basis;
    const subtotal = netCents / 100, vatAmount = vatCents / 100, grandTotal = totalCents / 100;
    const vatLabel = vatPercent ? `MwSt (${vatPercent}%)` : 'MwSt';
    const labelLeft = unitX; // exakt linksbündig mit "Einzelpreis"
    const valueWidth = numericRight - labelLeft;
    if (!args.basis.confirmationOnly) {
        doc.text('Zwischensumme', labelLeft, totalsY + 10);
        doc.text(`${subtotal.toFixed(2)} ${args.currency.toUpperCase()}`, labelLeft, totalsY + 10, { width: valueWidth, align: 'right' });
        doc.text(vatLabel, labelLeft, totalsY + 30);
        doc.text(`${vatAmount.toFixed(2)} ${args.currency.toUpperCase()}`, labelLeft, totalsY + 30, { width: valueWidth, align: 'right' });
    }
    doc.font('Helvetica-Bold');
    doc.text('Gesamt', labelLeft, totalsY + 52);
    doc.text(`${grandTotal.toFixed(2)} ${args.currency.toUpperCase()}`, labelLeft, totalsY + 52, { width: valueWidth, align: 'right' });
    doc.restore();
    if (args.basis.deliveryConsent) {
        const consent = args.basis.deliveryConsent;
        doc.font('Helvetica-Bold').fontSize(11).text('Bestätigung der sofortigen Bereitstellung', left, totalsY + 112);
        doc.font('Helvetica').fontSize(10).text(new Date(consent.acceptedMs).toISOString() + ' · ' + consent.text, left, doc.y + 6, { width: right - left });
    }
}
async function renderPdf(basis, rbr, terms) {
    const doc = new pdfkit_1.default({ size: 'A4', margin: 50 });
    const buffers = [];
    const result = new Promise((resolve, reject) => {
        doc.on('data', chunk => buffers.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(buffers)));
        doc.on('error', reject);
    });
    const total = basis.totalCents / 100;
    await renderStyledInvoice(doc, { invoiceNumber: basis.invoiceNumber, date: new Date(basis.dateMs),
        seller: basis.seller, buyer: basis.buyer, currency: basis.currency, basis, rbr,
        mediaThumb: basis.previewStoragePath ? await tryDownloadBufferFromStorage(basis.previewStoragePath, 5 * 1024 * 1024) : null,
        items: [{ description: basis.description, quantity: 1, unitPrice: total, total }] });
    if (terms) {
        doc.addPage();
        for (const [index, section] of terms.split('\n\n').entries()) {
            const paragraphs = section.split('\n');
            if (index === 0 || /^\d+\.\s/.test(paragraphs[0])) {
                if (doc.y > doc.page.height - 112)
                    doc.addPage();
                doc.fillColor('#000').font('Helvetica-Bold').fontSize(index === 0 ? 15 : 11).text(paragraphs.shift(), { width: 495 });
                doc.moveDown(0.35);
            }
            if (paragraphs.length) {
                doc.font('Helvetica').fontSize(10).text(paragraphs.join('\n'), { width: 495, lineGap: 1.5, paragraphGap: 3 });
                doc.moveDown(0.6);
            }
        }
    }
    doc.end();
    return result;
}
async function ensurePurchaseInvoice(userId, txId) {
    if (!(0, mediaPricing_1.validMediaId)(txId))
        throw new functions.https.HttpsError('invalid-argument', 'Ungültige Transaktion');
    const db = admin.firestore();
    const buyer = db.collection('users').doc(userId);
    const ref = buyer.collection('transactions').doc(txId);
    const basis = await db.runTransaction(async (tx) => {
        var _a, _b, _c;
        const snap = await tx.get(ref), row = snap.data();
        if (!row)
            throw new functions.https.HttpsError('not-found', 'Transaktion nicht gefunden');
        if (!['credit_purchase', 'media_purchase', 'credit_spent', 'credit_earned'].includes(row.type) || row.status !== 'completed' ||
            (row.type === 'credit_earned' && txId.startsWith('sale_'))) {
            throw new functions.https.HttpsError('failed-precondition', 'Keine bestätigte Buchung');
        }
        if (row.invoiceBasis)
            return row.invoiceBasis;
        const existingPath = (0, mediaDeletion_1.storageObjectPath)(row.invoicePdfUrl, admin.storage().bucket().name);
        const prefix = `invoices/${userId}/`;
        const existingNumber = (existingPath === null || existingPath === void 0 ? void 0 : existingPath.startsWith(prefix)) && existingPath.endsWith('.pdf') ? existingPath.slice(prefix.length, -4) : undefined;
        const number = row.invoiceNumber || ((0, mediaPricing_1.validMediaId)(existingNumber) ? existingNumber : undefined) || 'D-' + (0, mediaPricing_1.mediaKey)([userId, txId]).slice(0, 24);
        if (!(0, mediaPricing_1.validMediaId)(number))
            throw new functions.https.HttpsError('failed-precondition', 'Ungültige Rechnungsnummer');
        const buyerProfile = await tx.get(buyer);
        let sellerId = row.sellerId || (row.type === 'credit_earned' ? userId : undefined);
        if (!sellerId && row.type !== 'credit_purchase' && (0, mediaPricing_1.validMediaId)(row.avatarId)) {
            sellerId = (await tx.get(db.collection('avatars').doc(row.avatarId))).get('userId');
        }
        const seller = (0, mediaPricing_1.validMediaId)(sellerId) ? await tx.get(db.collection('users').doc(sellerId)) : undefined;
        const date = (_c = (_b = (_a = row.createdAt) === null || _a === void 0 ? void 0 : _a.toMillis) === null || _b === void 0 ? void 0 : _b.call(_a)) !== null && _c !== void 0 ? _c : (typeof row.createdAt === 'number' ? row.createdAt : snap.createTime.toMillis());
        const fixed = (0, invoiceBasis_1.invoiceBasis)(row, number, date, userId, buyerProfile.data(), seller === null || seller === void 0 ? void 0 : seller.data());
        tx.update(ref, { invoiceBasis: fixed, invoiceNumber: number });
        return fixed;
    });
    const bucket = admin.storage().bucket(), number = basis.invoiceNumber;
    if (!(0, mediaPricing_1.validMediaId)(number))
        throw new functions.https.HttpsError('failed-precondition', 'Ungültige Rechnungsnummer');
    const base = `invoices/${userId}/${number}`;
    const pdf = bucket.file(base + '.pdf'), xml = bucket.file(base + '.xml');
    async function createMissing(file, type, content) {
        if ((await file.exists())[0])
            return;
        try {
            await file.save(await content(), { contentType: type, resumable: false, preconditionOpts: { ifGenerationMatch: 0 } });
        }
        catch (error) {
            if (Number(error.code) !== 412)
                throw error;
        }
    }
    const terms = basis.confirmationId ? await (0, purchaseConfirmation_1.confirmedTerms)(basis.confirmationId) : undefined;
    await Promise.all([createMissing(pdf, 'application/pdf', () => renderPdf(basis, 'RBR-' + number, terms)),
        createMissing(xml, 'application/xml', async () => (0, invoiceBasis_1.invoiceXml)(basis, terms))]);
    return { invoiceNumber: number, invoicePdfPath: pdf.name, invoiceXmlPath: xml.name, status: 'ready' };
}
// Older clients open an external URL. New clients download the immutable object
// with Firebase Auth; neither automatic creation nor private download needs signing.
async function legacyInvoiceUrls(files) {
    const bucket = admin.storage().bucket();
    const expires = Date.now() + 15 * 60 * 1000;
    const [pdf, xml] = await Promise.all([files.invoicePdfPath, files.invoiceXmlPath].map(path => bucket.file(path).getSignedUrl({ action: 'read', expires, version: 'v4' })));
    return { invoicePdfUrl: pdf[0], invoiceXmlUrl: xml[0] };
}
// The buyer receives a personal, durable copy as soon as the purchase is booked.
exports.prepareMediaPurchaseConfirmation = functions.region('us-central1')
    .runWith({ failurePolicy: true }).firestore.document('users/{uid}/transactions/{transactionId}')
    .onCreate(async (snap, context) => {
    var _a;
    const row = snap.data();
    if (!row.deliveryConsent || !['credit_spent', 'media_purchase'].includes(row.type) ||
        row.status !== 'completed' || !((_a = row.invoiceBasis) === null || _a === void 0 ? void 0 : _a.deliveryConsent))
        return;
    await ensurePurchaseInvoice(context.params.uid, context.params.transactionId);
});
exports.ensureInvoiceFiles = functions.region('us-central1').https.onCall(async (data, context) => {
    if (!context.auth)
        throw new functions.https.HttpsError('unauthenticated', 'Nicht angemeldet');
    const files = await ensurePurchaseInvoice(context.auth.uid, data === null || data === void 0 ? void 0 : data.transactionId);
    return (data === null || data === void 0 ? void 0 : data.format) === 'private' ? files : { ...files, ...await legacyInvoiceUrls(files) };
});
// Older clients supply the invoice number. Resolve it against the owner's ledger.
exports.generateInvoice = functions.region('us-central1').https.onCall(async (data, context) => {
    var _a;
    const uid = (_a = context.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid || uid !== (data === null || data === void 0 ? void 0 : data.userId))
        throw new functions.https.HttpsError('permission-denied', 'Falscher Rechnungsinhaber');
    if (!(0, mediaPricing_1.validMediaId)(data.invoiceNumber))
        throw new functions.https.HttpsError('invalid-argument', 'Ungültige Rechnungsnummer');
    const matches = await admin.firestore().collection('users').doc(uid).collection('transactions')
        .where('invoiceNumber', '==', data.invoiceNumber).limit(2).get();
    if (matches.size !== 1)
        throw new functions.https.HttpsError('not-found', 'Kein eindeutiger Buchungsbeleg');
    const result = await ensurePurchaseInvoice(uid, matches.docs[0].id);
    return { url: (await legacyInvoiceUrls(result)).invoicePdfUrl, path: result.invoicePdfPath };
});
//# sourceMappingURL=invoiceGenerator.js.map