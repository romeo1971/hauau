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
exports.musicPriceOptions = exports.musicProductOptions = exports.musicTariffSource = void 0;
exports.validatedMusicContract = validatedMusicContract;
exports.permitsMusicSample = permitsMusicSample;
exports.publicMusicOffer = publicMusicOffer;
exports.quoteMusicLicense = quoteMusicLicense;
exports.musicCheckoutOptions = musicCheckoutOptions;
exports.settleMusicLicense = settleMusicLicense;
exports.settleMusicLicenseLine = settleMusicLicenseLine;
exports.musicQuoteFromTaxAmounts = musicQuoteFromTaxAmounts;
exports.roundMusicSale = roundMusicSale;
exports.allocateMusicReserve = allocateMusicReserve;
exports.bookMusicLicense = bookMusicLicense;
exports.recordMusicDownload = recordMusicDownload;
exports.adminMusicLicensing = adminMusicLicensing;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v1/https");
const verifiedStillImage_1 = require("./verifiedStillImage");
const mediaMoment_1 = require("./mediaMoment");
const mediaDeletion_1 = require("./mediaDeletion");
const trackDuration_1 = require("./trackDuration");
// Published single-download terms. Enabling them requires the operator's contract.
exports.musicTariffSource = 'https://www.gema.de/de/musiknutzer/tarifuebersicht/tarif-vr-od-7';
const microsPerCent = 10000;
const singleMinimumMicros = 91000;
const singleRateBps = 1025;
const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });
const validId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 512 && !id.includes('/');
const denied = (text) => new https_1.HttpsError('failed-precondition', text, { reason: 'music_license' });
const review = () => new https_1.HttpsError('failed-precondition', 'Gebiet, Zahlungs- oder Steuernachweis der Musiklizenz prüfen.', { reason: 'music_review' });
const contracts = () => admin.firestore().collection('musicLicenseSettings').doc('contract');
const sales = (month) => admin.firestore().collection('musicLicenseReports').doc(month).collection('sales');
function isDay(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function validatedMusicContract(input) {
    if ((input === null || input === void 0 ? void 0 : input.active) === false)
        return { active: false };
    if ((input === null || input === void 0 ? void 0 : input.active) !== true || input.tariff !== 'VR-OD7' || input.territory !== 'DE' ||
        typeof input.contractReference !== 'string' || !input.contractReference.trim() || input.contractReference.length > 300 ||
        !isDay(input.validFrom) || !isDay(input.validUntil) || input.validFrom > input.validUntil ||
        input.taxLiability !== 'seller' ||
        ![input.audioTaxCode, input.musicVideoTaxCode].every(code => typeof code === 'string' && /^txcd_\d{8}$/.test(code)) ||
        input.priceOnlyBasisConfirmed !== true || input.territoryControlConfirmed !== true || input.standardSingleRatesConfirmed !== true)
        throw new https_1.HttpsError('invalid-argument', 'Vertragsdaten, Gebietsprüfung und Steuerkonfiguration vollständig angeben.');
    return { active: true, tariff: 'VR-OD7', territory: 'DE', contractReference: input.contractReference.trim(),
        validFrom: input.validFrom, validUntil: input.validUntil, taxLiability: input.taxLiability, audioTaxCode: input.audioTaxCode,
        musicVideoTaxCode: input.musicVideoTaxCode, priceOnlyBasisConfirmed: true, territoryControlConfirmed: true, standardSingleRatesConfirmed: true };
}
async function currentMusicSource(offer, generation) {
    var _a;
    const expected = (_a = offer.musicRights) === null || _a === void 0 ? void 0 : _a.sourceGeneration;
    if (!expected) {
        const r = offer.musicRights;
        if (((r === null || r === void 0 ? void 0 : r.kind) !== 'noMusic' && (r === null || r === void 0 ? void 0 : r.kind) !== 'direct') || !/^https?:\/\//i.test(offer.mediaUrl))
            return false;
        let url;
        try {
            url = new URL(offer.mediaUrl);
        }
        catch (_b) {
            return false;
        }
        if (!admin.app().options.storageBucket)
            return !url.hostname.endsWith('.googleapis.com') &&
                !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
        return (0, mediaDeletion_1.storageObjectPath)(offer.mediaUrl, admin.storage().bucket().name) === null;
    }
    if (generation !== undefined)
        return generation === expected;
    const path = (0, mediaMoment_1.sourcePath)(offer, offer.mediaUrl);
    if (!path)
        return false;
    try {
        return String((await admin.storage().bucket().file(path).getMetadata())[0].generation) === expected;
    }
    catch (error) {
        if (Number(error.code) === 404)
            return false;
        throw error;
    }
}
/** Downloads, public samples and use in advertising have separate rights. */
async function permitsMusicSample(offer, generation) {
    var _a;
    const rights = offer.musicRights;
    if (!rights)
        return offer.mediaType === 'image' && !!admin.app().options.storageBucket && (0, verifiedStillImage_1.isVerifiedStillImage)(offer, generation);
    return (rights.kind === 'noMusic' || rights.kind === 'direct' && ((_a = rights.territories) === null || _a === void 0 ? void 0 : _a.includes('WORLD')) === true)
        && await currentMusicSource(offer, generation);
}
async function publicMusicOffer(tx, offer, bundle = false) {
    var _a, _b;
    if (await permitsMusicSample(offer))
        return { musicTdmReserved: false };
    if (((_a = offer.musicRights) === null || _a === void 0 ? void 0 : _a.kind) !== 'gemaFull')
        return null;
    // Only test whether an offer can be advertised as available. Checkout freezes the actual seller / tax account.
    try {
        const profile = await tx.get(offer.avatar.ref.firestore.collection('users').doc(offer.sellerId));
        const license = await quoteMusicLicense(tx, [offer], { buyerId: null, method: 'stripe', currency: offer.currency,
            grossCents: offer.cents, bundle, sellerAccount: profile.get('stripeConnectAccountId') });
        return { musicTdmReserved: !!license };
    }
    catch (error) {
        if (((_b = error.details) === null || _b === void 0 ? void 0 : _b.reason) === 'music_license')
            return null;
        throw error;
    }
}
async function quoteMusicLicense(tx, offers, context) {
    var _a;
    if (!offers.length)
        throw denied('Angaben zum Inhalt fehlen.');
    let music;
    for (const offer of offers) {
        const r = offer.musicRights;
        if (await permitsMusicSample(offer, context.generation))
            continue;
        if (!r || r.kind === 'unknown')
            throw denied('Der Anbieter muss die Musikrechte dieser Datei angeben.');
        if (!await currentMusicSource(offer, context.generation))
            throw denied('Die Erklärung muss zur aktuellen Originaldatei gehören.');
        if (r.kind === 'direct')
            throw denied('Die räumlich eingeschränkten Direktrechte sind für diesen Download noch nicht eingerichtet.');
        if (r.kind !== 'gemaFull' || !offer.saleRights || !((_a = r.territories) === null || _a === void 0 ? void 0 : _a.some(t => t === 'DE' || t === 'WORLD')) || r.workCount !== 1 ||
            !r.workReference || !r.durationMs || r.durationMs > trackDuration_1.maxSingleMs ||
            !(offer.mediaType === 'audio' && r.usage === 'musicTrack' || offer.mediaType === 'video' && r.usage === 'musicVideo'))
            throw denied('Für diese Rechtenutzung ist die Musiklizenz noch nicht eingerichtet.');
        music = offer;
    }
    if (!music)
        return null;
    if (context.bundle || offers.length !== 1)
        throw denied('Für Musikpakete ist noch kein Tarif eingerichtet.');
    if (context.method !== 'stripe' || context.currency !== 'eur' || !Number.isSafeInteger(context.grossCents) || context.grossCents <= 0)
        throw denied('Für diesen Titel ist eine Euro-Kartenzahlung mit Gebietsnachweis erforderlich.');
    const config = await tx.get(contracts());
    if (!config.exists || config.get('terms.active') !== true)
        throw denied('Für diesen Titel ist kein aktiver GEMA-Vertrag hinterlegt.');
    const terms = validatedMusicContract(config.get('terms')), today = dayFormat.format(Date.now());
    if (!terms.active || today < terms.validFrom || today > terms.validUntil || !validId(config.get('revision')))
        throw denied('Der hinterlegte Musiklizenzvertrag ist derzeit nicht gültig.');
    const taxAccount = terms.taxLiability === 'seller' ? context.sellerAccount : null;
    if (terms.taxLiability === 'seller' && (typeof taxAccount !== 'string' || !/^acct_[a-zA-Z0-9_]+$/.test(taxAccount)))
        throw denied('Für die Steuerberechnung fehlt das bestätigte Verkäuferkonto.');
    const r = music.musicRights;
    return { schema: 'gema-single-v1', tariff: 'VR-OD7', contractRevision: config.get('revision'), contractReference: terms.contractReference,
        territory: terms.territory, validFrom: terms.validFrom, validUntil: terms.validUntil, rateBps: singleRateBps, minimumMicros: singleMinimumMicros,
        avatarId: music.avatarId, documentId: music.documentId, mediaType: music.mediaType, sellerId: music.sellerId, mediaName: music.mediaName,
        sourceVersion: r.sourceVersion, declarationId: r.receiptId, workReference: r.workReference, durationMs: r.durationMs,
        grossCents: context.grossCents, taxCode: music.mediaType === 'audio' ? terms.audioTaxCode : terms.musicVideoTaxCode, taxAccount: taxAccount !== null && taxAccount !== void 0 ? taxAccount : null };
}
function musicCheckoutOptions(t, account) {
    if (t && account && t.taxAccount !== account)
        throw review();
    return t ? { billing_address_collection: 'required', adaptive_pricing: { enabled: false }, automatic_tax: { enabled: true,
            liability: t.taxAccount && !account ? { type: 'account', account: t.taxAccount } : { type: 'self' } } } : {};
}
const musicProductOptions = (t) => t ? { tax_code: t.taxCode } : {};
exports.musicProductOptions = musicProductOptions;
const musicPriceOptions = (t) => t ? { tax_behavior: 'inclusive' } : {};
exports.musicPriceOptions = musicPriceOptions;
function settleMusicLicense(t, session, paidAt, account) {
    var _a;
    if (!t)
        return null;
    return settleEvidence(t, session, session.amount_total, (_a = session.total_details) === null || _a === void 0 ? void 0 : _a.amount_tax, paidAt, account);
}
function settleMusicLicenseLine(t, session, line, paidAt, account) {
    var _a, _b, _c;
    const product = (_a = line.price) === null || _a === void 0 ? void 0 : _a.product;
    const taxCode = product && typeof product === 'object' && !product.deleted ? product.tax_code : null;
    const taxCodeId = typeof taxCode === 'string' ? taxCode : taxCode === null || taxCode === void 0 ? void 0 : taxCode.id;
    if (!account || !line.id || line.quantity !== 1 || line.currency !== 'eur' || line.amount_discount !== 0 ||
        ((_b = line.price) === null || _b === void 0 ? void 0 : _b.unit_amount) !== t.grossCents || ((_c = line.price) === null || _c === void 0 ? void 0 : _c.tax_behavior) !== 'inclusive' || taxCodeId !== t.taxCode)
        throw review();
    return { ...settleEvidence(t, session, line.amount_total, line.amount_tax, paidAt, account), stripeLineId: line.id };
}
function settleEvidence(t, session, gross, tax, paidAt, account) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    const liability = (_a = session.automatic_tax) === null || _a === void 0 ? void 0 : _a.liability;
    const liableAccount = typeof (liability === null || liability === void 0 ? void 0 : liability.account) === 'string' ? liability.account : (_b = liability === null || liability === void 0 ? void 0 : liability.account) === null || _b === void 0 ? void 0 : _b.id;
    if (t.schema !== 'gema-single-v1' || typeof paidAt !== 'number' || !Number.isSafeInteger(paidAt) || paidAt <= 0 ||
        dayFormat.format(paidAt) < t.validFrom || dayFormat.format(paidAt) > t.validUntil ||
        session.payment_status !== 'paid' || session.status !== 'complete' || session.currency !== 'eur' || gross !== t.grossCents ||
        !Number.isSafeInteger(gross) || gross <= 0 || ((_d = (_c = session.customer_details) === null || _c === void 0 ? void 0 : _c.address) === null || _d === void 0 ? void 0 : _d.country) !== t.territory ||
        ((_e = session.automatic_tax) === null || _e === void 0 ? void 0 : _e.enabled) !== true || session.automatic_tax.status !== 'complete' ||
        (account ? t.taxAccount !== account || (liability === null || liability === void 0 ? void 0 : liability.type) !== 'self' : t.taxAccount ? (liability === null || liability === void 0 ? void 0 : liability.type) !== 'account' || liableAccount !== t.taxAccount : (liability === null || liability === void 0 ? void 0 : liability.type) !== 'self') ||
        typeof tax !== 'number' || !Number.isSafeInteger(tax) || tax < 0 || tax > gross ||
        ((_f = session.total_details) === null || _f === void 0 ? void 0 : _f.amount_discount) !== 0 || ((_h = (_g = session.total_details) === null || _g === void 0 ? void 0 : _g.amount_shipping) !== null && _h !== void 0 ? _h : 0) !== 0)
        throw review();
    const quote = musicQuoteFromTaxAmounts(t, gross, tax, session.id, paidAt);
    return account ? roundMusicSale(quote) : allocateMusicReserve(quote, 0);
}
function musicQuoteFromTaxAmounts(t, gross, tax, sessionId, paidAt) {
    if (t.schema !== 'gema-single-v1' || !Number.isSafeInteger(paidAt) || paidAt <= 0 || dayFormat.format(paidAt) < t.validFrom ||
        dayFormat.format(paidAt) > t.validUntil || gross !== t.grossCents || !Number.isSafeInteger(gross) || gross <= 0 ||
        !Number.isSafeInteger(tax) || tax < 0 || tax > gross)
        throw review();
    const netBasisCents = gross - tax;
    const royaltyMicros = Math.max(t.minimumMicros, netBasisCents * t.rateBps);
    if (!Number.isSafeInteger(royaltyMicros))
        throw review();
    return { ...t, paidAt, sessionId, taxCents: tax, netBasisCents, royaltyMicros,
        reserveCents: 0, previousSurplusMicros: 0, surplusMicros: 0 };
}
function roundMusicSale(q) {
    if (!Number.isSafeInteger(q.royaltyMicros) || q.royaltyMicros < 0)
        throw Error('Invalid music liability');
    const reserveCents = Math.ceil(q.royaltyMicros / microsPerCent);
    return { ...q, allocationPolicy: 'ceil-v1', reserveCents, previousSurplusMicros: 0, surplusMicros: reserveCents * microsPerCent - q.royaltyMicros };
}
/** Reproduce the original carry policy for checkouts that predate Direct Charges. */
function allocateMusicReserve(q, previous) {
    const carry = previous === undefined ? 0 : previous;
    if (typeof carry !== 'number' || !Number.isSafeInteger(carry) || carry <= -microsPerCent || carry >= microsPerCent ||
        !Number.isSafeInteger(q.royaltyMicros) || q.royaltyMicros < 0)
        throw Error('Invalid music reserve balance');
    const required = q.royaltyMicros - carry;
    const reserveCents = Math.max(0, Math.round(required / microsPerCent));
    const surplusMicros = reserveCents * microsPerCent - required;
    return { ...q, previousSurplusMicros: carry, reserveCents, surplusMicros };
}
function bookMusicLicense(tx, saleId, sellerId, q) {
    if (sellerId !== q.sellerId)
        throw Error('Invalid music reserve owner');
    const period = dayFormat.format(q.paidAt).slice(0, 7);
    tx.create(sales(period).doc(saleId), { ...q, saleId, kind: 'download_sale_reserve', period, currency: 'eur',
        ...(q.allocationPolicy && { licenseRoundingRevenueMicros: q.surplusMicros }) });
    if (!q.allocationPolicy)
        tx.update(admin.firestore().collection('users').doc(sellerId), { musicReserveSurplusMicros: q.surplusMicros });
}
function recordMusicDownload(tx, terms, saleId, attempt, bytes, issuedAt, confirmed) {
    const period = dayFormat.format(issuedAt).slice(0, 7);
    if (!validId(saleId) || !validId(attempt) || !Number.isSafeInteger(bytes) || bytes < 0)
        throw Error('Invalid music download receipt');
    const receipt = admin.firestore().collection('musicLicenseReports').doc(period).collection('downloads').doc(attempt);
    tx.set(receipt, {
        attempt, saleId, bytes, issuedAt, period, kind: confirmed ? 'completed_download' : 'download_issued',
        ...(confirmed && { completedAt: Date.now() }), territory: terms.territory, tariff: terms.tariff,
        contractRevision: terms.contractRevision, workReference: terms.workReference, mediaName: terms.mediaName, sellerId: terms.sellerId,
        avatarId: terms.avatarId, documentId: terms.documentId, sourceVersion: terms.sourceVersion, declarationId: terms.declarationId
    });
}
// Called only by the authenticated operator route. Historical versions and the accounting entries are private.
async function adminMusicLicensing(uid, input) {
    var _a;
    const ref = contracts();
    const view = (data) => {
        var _a, _b, _c, _d;
        return ({ terms: (_a = data === null || data === void 0 ? void 0 : data.terms) !== null && _a !== void 0 ? _a : null, revision: (_b = data === null || data === void 0 ? void 0 : data.revision) !== null && _b !== void 0 ? _b : null,
            updatedBy: (_c = data === null || data === void 0 ? void 0 : data.updatedBy) !== null && _c !== void 0 ? _c : null, updatedAt: (_d = data === null || data === void 0 ? void 0 : data.updatedAt) !== null && _d !== void 0 ? _d : null });
    };
    if ((input === null || input === void 0 ? void 0 : input.operation) === 'get')
        return view((await ref.get()).data());
    if ((input === null || input === void 0 ? void 0 : input.operation) === 'save') {
        const terms = validatedMusicContract(input.terms), rev = ref.collection('versions').doc();
        return ref.firestore.runTransaction(async (tx) => {
            var _a, _b;
            const current = await tx.get(ref);
            if (((_a = input.revision) !== null && _a !== void 0 ? _a : null) !== ((_b = current.get('revision')) !== null && _b !== void 0 ? _b : null))
                throw new https_1.HttpsError('aborted', 'Vertragsstand wurde geändert. Bitte neu laden.');
            const record = { terms, revision: rev.id, updatedAt: Date.now(), updatedBy: uid };
            tx.create(rev, record);
            tx.set(ref, record);
            return record;
        });
    }
    if (['usage', 'report'].includes(input === null || input === void 0 ? void 0 : input.operation) && typeof input.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(input.month) &&
        (input.after == null || validId(input.after))) {
        const collection = input.operation === 'usage' ? admin.firestore().collection('musicLicenseReports').doc(input.month).collection('downloads') : sales(input.month);
        const base = collection.orderBy(admin.firestore.FieldPath.documentId());
        const page = await (input.after ? base.startAfter(input.after) : base).limit(101).get();
        const rows = page.docs.slice(0, 100).map(s => s.data());
        const next = page.size > 100 ? page.docs[99].id : null;
        if (input.operation === 'usage') {
            const bytes = rows.reduce((n, r) => n + r.bytes, 0);
            if (!Number.isSafeInteger(bytes))
                throw Error('Invalid usage report');
            const downloads = rows.filter(row => row.kind === 'completed_download').length;
            return { month: input.month, rows, totals: { downloads, issued: rows.length, bytes }, next };
        }
        const totals = { royaltyMicros: 0, reserveCents: 0, netBasisCents: 0, licenseRoundingRevenueMicros: 0 };
        for (const row of rows)
            for (const key of ['royaltyMicros', 'reserveCents', 'netBasisCents', 'licenseRoundingRevenueMicros']) {
                totals[key] += (_a = row[key]) !== null && _a !== void 0 ? _a : 0;
                if (!Number.isSafeInteger(totals[key]))
                    throw Error('Invalid music report amount');
            }
        return { month: input.month, rows, totals, next };
    }
    throw new https_1.HttpsError('invalid-argument', 'Unbekannte Lizenzaktion oder ungültiger Berichtszeitraum.');
}
//# sourceMappingURL=mediaMusicLicense.js.map