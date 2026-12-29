const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const admin = require('firebase-admin');
const { File } = require('@google-cloud/storage');
const {createMockUserToken} = require('@firebase/util');
const { invoiceBasis, invoiceXml } = require('../lib/invoiceBasis');
const { ensurePurchaseInvoice, ensureInvoiceFiles, prepareMediaPurchaseConfirmation } = require('../lib/invoiceGenerator');
const { settleCreditsShopSession } = require('../lib/stripeCheckout');
const { recordMomentDownload } = require('../lib/mediaPurchase');

test('XML records the gross checkout amount and escapes buyer and seller text', () => {
  const basis = invoiceBasis({type:'credit_purchase', credits:50, amount:525, currency:'eur'}, 'test', 0,
    'buyer', {name:'A & B'}, {name:'<Seller>', country:'DE'});
  assert.deepEqual([basis.netCents,basis.vatCents,basis.totalCents],[441,84,525]);
  assert.match(invoiceXml(basis), /<Total>5.25<\/Total>/);
  assert.match(invoiceXml(basis), /A &amp; B/);
  assert.match(invoiceXml(basis), /&lt;Seller&gt;/);
});

test('paid invoice, independent file recovery and scoped library counters', {
  skip:!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST
}, async t => {
  for (const host of [process.env.FIRESTORE_EMULATOR_HOST, process.env.FIREBASE_STORAGE_EMULATOR_HOST]) {
    assert.match(host,/^127\.0\.0\.1:\d+$/);
  }
  const app = admin.initializeApp({projectId:'demo-invoice-library', storageBucket:'demo-invoice-library.appspot.com'});
  try {
    t.mock.method(File.prototype, 'getSignedUrl', async () => { throw Error('signBlob unavailable'); });
    const user = app.firestore().collection('users').doc();
    await user.set({displayName:'Original Buyer', credits:0});
    const session = {id:'cs_' + user.id, client_reference_id:user.id, mode:'payment', payment_status:'paid',
      metadata:{type:'credits_purchase', userId:user.id, credits:'50', bookingVersion:'2'}, amount_total:525, currency:'eur', payment_intent:'pi_test'};
    await settleCreditsShopSession(session);
    await user.update({displayName:'Later name'});
    const [a,b] = await Promise.all([ensurePurchaseInvoice(user.id,session.id), ensurePurchaseInvoice(user.id,session.id)]);
    assert.equal(a.invoiceNumber,b.invoiceNumber);
    const bucket = app.storage().bucket();
    const base = 'invoices/' + user.id + '/' + a.invoiceNumber;
    const pdf = bucket.file(base + '.pdf'), xml = bucket.file(base + '.xml');
    const pdfBody = (await pdf.download())[0];
    const text = execFileSync('pdftotext', ['-','-'], {input:pdfBody, encoding:'utf8'});
    assert.match(text,/5\.25 EUR/);
    assert.match(text,/Original Buyer/);
    assert.doesNotMatch(text,/Later name/);
    const xmlBody = (await xml.download())[0];
    assert.match(xmlBody.toString(),/<Total>5.25<\/Total>/);
    assert.match(xmlBody.toString(),/Original Buyer/);
    const gen = (await pdf.getMetadata())[0].generation;
    await xml.delete();
    await ensurePurchaseInvoice(user.id, session.id);
    assert.equal((await pdf.getMetadata())[0].generation, gen);
    assert.deepEqual((await pdf.download())[0], pdfBody);
    assert.deepEqual((await xml.download())[0], xmlBody);

    // Older ledgers sometimes have only their previously generated PDF link.
    const legacy = user.collection('transactions').doc('historical-ledger');
    const legacyPdf = bucket.file('invoices/' + user.id + '/historical-number.pdf');
    await legacyPdf.save(pdfBody);
    const legacyGeneration = (await legacyPdf.getMetadata())[0].generation;
    await legacy.set({type:'credit_purchase', status:'completed', credits:50, amount:525,
      currency:'eur', invoicePdfUrl:`gs://${bucket.name}/${legacyPdf.name}`});
    const resolved = await ensurePurchaseInvoice(user.id, legacy.id);
    assert.equal(resolved.invoiceNumber,'historical-number');
    assert.deepEqual((await legacyPdf.download())[0],pdfBody);
    assert.equal((await legacyPdf.getMetadata())[0].generation,legacyGeneration);
    assert.equal(resolved.status,'historical_pdf_only');
    assert.equal(resolved.invoiceXmlPath,undefined);
    assert.equal((await legacy.get()).get('invoiceBasis'),undefined);
    const legacyXml = bucket.file('invoices/' + user.id + '/historical-number.xml');
    assert.equal((await legacyXml.exists())[0],false);
    await legacyXml.save(xmlBody);
    assert.equal((await ensurePurchaseInvoice(user.id,legacy.id)).invoiceXmlPath,undefined);
    assert.deepEqual((await legacyXml.download())[0],xmlBody);
    const missing = user.collection('transactions').doc('missing-original');
    await missing.set({type:'credit_purchase',status:'completed',credits:50,amount:525,invoiceNumber:'missing'});
    await assert.rejects(ensurePurchaseInvoice(user.id,missing.id),error=>error.code==='failed-precondition');
    assert.equal((await missing.get()).get('invoiceBasis'),undefined);

    // A media PDF embeds only the copy addressed by this particular purchase.
    const {invoicePreviewPath} = require('../lib/mediaMoment');
    const asset = {avatarId:'avatar', sellerId:'seller', mediaType:'image', mediaName:'picture.png',
      mediaUrl:'gs://' + bucket.name + '/avatars/avatar/picture.png', sourceGeneration:'22'};
    const preview = invoicePreviewPath(user.id, 'moment', asset, 'order');
    assert.equal(preview,`users/${user.id}/moments/avatar/moment_order_original_picture.png`);
    await bucket.file(preview).save(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aCxkAAAAASUVORK5CYII=', 'base64'));
    const mediaTx = user.collection('transactions').doc('media-with-image');
    const consent={version:'digital-media-v1',text:'Ich stimme der sofortigen Bereitstellung zu.',acceptedAt:admin.firestore.Timestamp.fromMillis(1735689600000)};
    const mediaBasis = invoiceBasis({amount:300,mediaName:'Picture',previewStoragePath:preview,deliveryConsent:consent}, 'media-invoice', Date.now(), user.id);
    const {queueSingleConfirmation,confirmationId,purchaseContract}=require('../lib/purchaseConfirmation');
    mediaBasis.confirmationId=confirmationId(mediaTx);
    await app.firestore().runTransaction(async tx=>{
      tx.create(mediaTx,{type:'media_purchase',status:'completed',invoiceBasis:mediaBasis,deliveryConsent:consent});
      queueSingleConfirmation(tx,mediaTx,user.id,mediaBasis,'stripe','Picture',purchaseContract());
    });
    await prepareMediaPurchaseConfirmation.run(await mediaTx.get(), {params:{uid:user.id,transactionId:mediaTx.id}});
    const receiptFiles=await ensureInvoiceFiles.run({transactionId:mediaTx.id,format:'private'},{auth:{uid:user.id}});
    assert.equal(receiptFiles.invoicePdfPath,`invoices/${user.id}/media-invoice.pdf`);
    await assert.rejects(ensureInvoiceFiles.run({transactionId:mediaTx.id,format:'private'},{auth:{uid:'other'}}), /nicht gefunden/);
    const privatePdfUrl = 'http://' + process.env.FIREBASE_STORAGE_EMULATOR_HOST +
      '/v0/b/' + bucket.name + '/o/' + encodeURIComponent(receiptFiles.invoicePdfPath) + '?alt=media';
    const readAs = uid => fetch(privatePdfUrl, {headers: {
      Authorization:'Bearer ' + createMockUserToken({sub:uid},app.options.projectId),
    }});
    assert.equal((await readAs(user.id)).status,200);
    assert.ok([401,403].includes((await readAs('other')).status));
    assert.ok([401,403].includes((await fetch(privatePdfUrl)).status));
    const illustrated = (await bucket.file('invoices/' + user.id + '/media-invoice.pdf').download())[0];
    if(process.env.HAUAU_RECEIPT_PREVIEW)require('node:fs').writeFileSync(process.env.HAUAU_RECEIPT_PREVIEW,illustrated);
    assert.match(illustrated.toString('latin1'), /\/Subtype \/Image/);
    const confirmationText=execFileSync('pdftotext',['-','-'],{input:illustrated,encoding:'utf8'});
    assert.match(confirmationText,/2025-01-01T00:00:00.000Z/);
    assert.match(confirmationText,/sofortigen Bereitstellung/);
    assert.match(confirmationText,/Kaufbestätigung/);
    assert.match(confirmationText,/Widerruf bei Fernabsatzverträgen/);
    assert.match(confirmationText,/Muster für eine freiwillige Widerrufserklärung/);
    assert.match(confirmationText,/Verantwortung und Streitfälle/);
    const confirmationXml=(await bucket.file(receiptFiles.invoiceXmlPath).download())[0].toString();
    assert.ok(confirmationXml.endsWith('</PurchaseConfirmation>'));
    assert.ok(!confirmationXml.includes('<Tax'));
    assert.match(confirmationXml,/<ContractTerms>Nutzungsbedingungen für hauau/);
    assert.match(confirmationXml, /DeliveryConsent acceptedAt="2025-01-01/);

    const moment = user.collection('moments').doc('same'), receipt = user.collection('purchased_media').doc('same');
    await moment.set({type:'audio', avatarId:'a', mediaId:'new', downloadCount:2});
    await receipt.set({type:'audio', avatarId:'a', downloadCount:0, maxDownloads:1});
    const request = {userId:user.id, collection:'purchased_media', id:'same', avatarId:'a', mediaType:'audio', mediaId:'same'};
    const count = (data) => recordMomentDownload.run(data,{auth:{uid:user.id}});
    const calls = await Promise.allSettled([count(request),count(request)]);
    assert.equal(calls.filter(x => x.status === 'fulfilled').length,1);
    assert.equal((await receipt.get()).get('downloadCount'),1);
    assert.equal((await moment.get()).get('downloadCount'),2);
    await assert.rejects(count({...request,collection:'moments'}), /changed/);
    await assert.rejects(count({...request,userId:'other'}), /changed/);
  } finally { await app.delete(); }
});
