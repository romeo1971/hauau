"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.company = company;
exports.invoiceBasis = invoiceBasis;
exports.invoiceXml = invoiceXml;
const sellerDisclosure_1 = require("./sellerDisclosure");
function company() {
    return {
        name: (process.env.INVOICE_COMPANY_NAME || 'Cloudriza UG (haftungsbeschränkt)').trim(),
        street: (process.env.INVOICE_COMPANY_STREET || 'Wasserturmstraße 23').trim(),
        postalCode: (process.env.INVOICE_COMPANY_POSTAL || '85737').trim(),
        city: (process.env.INVOICE_COMPANY_CITY || 'Ismaning').trim(),
        country: (process.env.INVOICE_COMPANY_COUNTRY || 'DE').trim(),
        vatId: (process.env.INVOICE_COMPANY_VATID || 'DE345960840').trim(),
    };
}
function invoiceBasis(row, invoiceNumber, dateMs, buyerId, buyerData = {}, sellerData) {
    var _a, _b, _c;
    const firstText = (...values) => values.find((value) => typeof value === 'string' && !!value.trim());
    const fullName = [sellerData === null || sellerData === void 0 ? void 0 : sellerData.firstName, sellerData === null || sellerData === void 0 ? void 0 : sellerData.lastName].filter(Boolean).join(' ');
    const name = firstText((sellerData === null || sellerData === void 0 ? void 0 : sellerData.businessType) === 'company' && sellerData.businessName, sellerData === null || sellerData === void 0 ? void 0 : sellerData.companyName, fullName, sellerData === null || sellerData === void 0 ? void 0 : sellerData.displayName, sellerData === null || sellerData === void 0 ? void 0 : sellerData.name);
    const declared = (0, sellerDisclosure_1.publicSeller)((_a = row.deliveryConsent) === null || _a === void 0 ? void 0 : _a.seller);
    const seller = declared !== null && declared !== void 0 ? declared : (name ? { name } : company());
    if (!declared && name && sellerData) {
        for (const k of ['street', 'city', 'postalCode', 'country']) {
            const value = firstText(sellerData.businessType === 'company' && sellerData['business' + k[0].toUpperCase() + k.slice(1)], (_b = sellerData.address) === null || _b === void 0 ? void 0 : _b[k], sellerData[k]);
            if (value)
                seller[k] = value;
        }
        const vat = firstText(sellerData.vatId, sellerData.taxId);
        if (vat)
            seller.vatId = vat;
    }
    const buyer = { name: firstText(buyerData.displayName, buyerData.name, row.userName) || buyerId };
    if (typeof buyerData.email === 'string' && buyerData.email)
        buyer.email = buyerData.email;
    const totalCents = row.amount;
    if (!Number.isSafeInteger(totalCents) || totalCents < 0)
        throw Error('Invalid recorded invoice amount');
    // For a marketplace seller, the registered country alone does not establish the VAT due.
    const confirmationOnly = Boolean(row.deliveryConsent);
    const vatPercent = !confirmationOnly && ((_c = seller.country) === null || _c === void 0 ? void 0 : _c.toUpperCase()) === 'DE' ? 19 : 0;
    // The checkout ledger records exactly what was paid, including any service fee.
    const netCents = Math.round(totalCents * 100 / (100 + vatPercent));
    const description = row.type === 'credit_purchase' ? `${row.credits} Credits` :
        (row.mediaName || 'Kauf') + (row.credits ? ` (${row.credits} Credits)` : '');
    return { invoiceNumber, dateMs, ...(confirmationOnly && { confirmationOnly: true }), currency: String(row.currency || 'EUR').toUpperCase(),
        ...(typeof row.previewStoragePath === 'string' && row.previewStoragePath.startsWith('users/' + buyerId + '/moments/') && { previewStoragePath: row.previewStoragePath }),
        ...(row.deliveryConsent && { deliveryConsent: { text: row.deliveryConsent.text, acceptedMs: row.deliveryConsent.acceptedAt.toMillis() } }),
        description, buyer, seller, totalCents, netCents, vatCents: totalCents - netCents, vatPercent };
}
function invoiceXml(basis, terms) {
    const escape = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    const amount = (cents) => (cents / 100).toFixed(2);
    const fields = ['kind', 'street', 'postalCode', 'city', 'country', 'email', 'phone', 'register']
        .filter(key => basis.seller.kind && basis.seller[key]).map(key => `<${key}>${escape(basis.seller[key])}</${key}>`).join('');
    const tag = basis.confirmationOnly ? 'PurchaseConfirmation' : 'Invoice';
    return '<?xml version="1.0" encoding="UTF-8"?>\n<' + tag + '>' +
        `<ID>${escape(basis.invoiceNumber)}</ID><Date>${new Date(basis.dateMs).toISOString().slice(0, 10)}</Date>` +
        `<Seller><Name>${escape(basis.seller.name)}</Name>${basis.seller.vatId ? '<VAT>' + escape(basis.seller.vatId) + '</VAT>' : ''}${fields}</Seller>` +
        `<Buyer><Name>${escape(basis.buyer.name)}</Name>${basis.buyer.email ? '<Email>' + escape(basis.buyer.email) + '</Email>' : ''}</Buyer>` +
        `<Description>${escape(basis.description)}</Description>` +
        (basis.confirmationOnly ? '' : `<Subtotal>${amount(basis.netCents)}</Subtotal><Tax rate="${basis.vatPercent}">${amount(basis.vatCents)}</Tax>`) +
        `<Total>${amount(basis.totalCents)}</Total>` +
        `<Currency>${escape(basis.currency)}</Currency>` +
        (basis.deliveryConsent ? `<DeliveryConsent acceptedAt="${new Date(basis.deliveryConsent.acceptedMs).toISOString()}">${escape(basis.deliveryConsent.text)}</DeliveryConsent>` : '') +
        (terms ? '<ContractTerms>' + escape(terms) + '</ContractTerms>' : '') +
        `</${tag}>`;
}
//# sourceMappingURL=invoiceBasis.js.map