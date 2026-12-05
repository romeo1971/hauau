import {publicSeller} from './sellerDisclosure';

type Party = {kind?:'private'|'trader'; phone?:string; register?:string; name: string; street?: string; postalCode?: string; city?: string; country?: string; vatId?: string; email?: string};
export type InvoiceBasis = {
  invoiceNumber: string; dateMs: number; currency: string; seller: Party; buyer: Party; description: string;
  confirmationOnly?: boolean; confirmationId?:string; deliveryConsent?: {text:string; acceptedMs:number}; previewStoragePath?: string; netCents: number; vatCents: number; totalCents: number; vatPercent: number;
};

export function company(): Party {
  return {
    name: (process.env.INVOICE_COMPANY_NAME || 'Cloudriza UG (haftungsbeschränkt)').trim(),
    street: (process.env.INVOICE_COMPANY_STREET || 'Wasserturmstraße 23').trim(),
    postalCode: (process.env.INVOICE_COMPANY_POSTAL || '85737').trim(),
    city: (process.env.INVOICE_COMPANY_CITY || 'Ismaning').trim(),
    country: (process.env.INVOICE_COMPANY_COUNTRY || 'DE').trim(),
    vatId: (process.env.INVOICE_COMPANY_VATID || 'DE345960840').trim(),
  };
}

export function invoiceBasis(row: FirebaseFirestore.DocumentData, invoiceNumber: string, dateMs: number,
    buyerId: string, buyerData: FirebaseFirestore.DocumentData = {}, sellerData?: FirebaseFirestore.DocumentData): InvoiceBasis {
  const firstText = (...values: unknown[]) => values.find((value): value is string => typeof value === 'string' && !!value.trim());
  const fullName = [sellerData?.firstName,sellerData?.lastName].filter(Boolean).join(' ');
  const name = firstText(sellerData?.businessType==='company' && sellerData.businessName, sellerData?.companyName, fullName, sellerData?.displayName, sellerData?.name);
  const declared = publicSeller(row.deliveryConsent?.seller);
  const seller: Party = declared ?? (name ? {name} : company());
  if (!declared && name && sellerData) {
    for (const k of ['street','city','postalCode','country'] as const) {
      const value = firstText(sellerData.businessType==='company' && sellerData['business'+k[0].toUpperCase()+k.slice(1)], sellerData.address?.[k], sellerData[k]);
      if (value) seller[k] = value;
    }
    const vat = firstText(sellerData.vatId, sellerData.taxId);
    if (vat) seller.vatId = vat;
  }
  const buyer: Party = {name: firstText(buyerData.displayName, buyerData.name, row.userName) || buyerId};
  if (typeof buyerData.email === 'string' && buyerData.email) buyer.email = buyerData.email;
  const totalCents = row.amount;
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) throw Error('Invalid recorded invoice amount');
  // For a marketplace seller, the registered country alone does not establish the VAT due.
  const confirmationOnly = Boolean(row.deliveryConsent);
  const vatPercent = !confirmationOnly && seller.country?.toUpperCase() === 'DE' ? 19 : 0;
  // The checkout ledger records exactly what was paid, including any service fee.
  const netCents = Math.round(totalCents * 100 / (100 + vatPercent));
  const description = row.type === 'credit_purchase' ? `${row.credits} Credits` :
    (row.mediaName || 'Kauf') + (row.credits ? ` (${row.credits} Credits)` : '');
  return {invoiceNumber, dateMs, ...(confirmationOnly && {confirmationOnly:true}), currency:String(row.currency || 'EUR').toUpperCase(),
    ...(typeof row.previewStoragePath === 'string' && row.previewStoragePath.startsWith('users/' + buyerId + '/moments/') && {previewStoragePath:row.previewStoragePath}),
    ...(row.deliveryConsent && {deliveryConsent:{text:row.deliveryConsent.text,acceptedMs:row.deliveryConsent.acceptedAt.toMillis()}}),
    description, buyer, seller, totalCents, netCents, vatCents:totalCents - netCents, vatPercent};
}

export function invoiceXml(basis: InvoiceBasis,terms?:string) {
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const amount = (cents: number) => (cents / 100).toFixed(2);
  const fields = (['kind','street','postalCode','city','country','email','phone','register'] as const)
    .filter(key=>basis.seller.kind && basis.seller[key]).map(key=>`<${key}>${escape(basis.seller[key]!)}</${key}>`).join('');
  const tag=basis.confirmationOnly?'PurchaseConfirmation':'Invoice';
  return '<?xml version="1.0" encoding="UTF-8"?>\n<'+tag+'>' +
    `<ID>${escape(basis.invoiceNumber)}</ID><Date>${new Date(basis.dateMs).toISOString().slice(0,10)}</Date>` +
    `<Seller><Name>${escape(basis.seller.name)}</Name>${basis.seller.vatId ? '<VAT>' + escape(basis.seller.vatId) + '</VAT>' : ''}${fields}</Seller>` +
    `<Buyer><Name>${escape(basis.buyer.name)}</Name>${basis.buyer.email ? '<Email>' + escape(basis.buyer.email) + '</Email>' : ''}</Buyer>` +
    `<Description>${escape(basis.description)}</Description>` +
    (basis.confirmationOnly?'':`<Subtotal>${amount(basis.netCents)}</Subtotal><Tax rate="${basis.vatPercent}">${amount(basis.vatCents)}</Tax>`) +
    `<Total>${amount(basis.totalCents)}</Total>` +
    `<Currency>${escape(basis.currency)}</Currency>` +
    (basis.deliveryConsent ? `<DeliveryConsent acceptedAt="${new Date(basis.deliveryConsent.acceptedMs).toISOString()}">${escape(basis.deliveryConsent.text)}</DeliveryConsent>` : '') +
    (terms ? '<ContractTerms>'+escape(terms)+'</ContractTerms>' : '') +
    `</${tag}>`;
}
