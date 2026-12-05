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
exports.musicPriceOptions = exports.musicProductOptions = exports.isGemaReservation = exports.needsMusicTariff = exports.isMusicLicenseSchema = exports.musicTariffSource = void 0;
exports.validatedMusicContract = validatedMusicContract;
exports.directSaleTerritories = directSaleTerritories;
exports.checkDirectSaleCountry = checkDirectSaleCountry;
exports.permitsMusicSample = permitsMusicSample;
exports.publicMusicOffer = publicMusicOffer;
exports.quoteMusicLicense = quoteMusicLicense;
exports.musicTermsForCountry = musicTermsForCountry;
exports.maxMusicRoyaltyMicros = maxMusicRoyaltyMicros;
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
const sellerFees_1 = require("./sellerFees");
const mediaDeletion_1 = require("./mediaDeletion");
const trackDuration_1 = require("./trackDuration");
const node_crypto_1 = require("node:crypto");
const negotiatedTariffs_1 = require("./negotiatedTariffs");
// Published single-download terms. Enabling them requires the operator's contract.
exports.musicTariffSource = 'https://www.gema.de/de/musiknutzer/tarifuebersicht/tarif-vr-od-7';
const microsPerCent = 10000;
const singleMinimumMicros = 91000;
const singleRateBps = 1025;
const validId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 512 && !id.includes('/');
const denied = (text) => new https_1.HttpsError('failed-precondition', text, { reason: 'music_license' });
const review = () => new https_1.HttpsError('failed-precondition', 'Gebiet, Zahlungs- oder Steuernachweis der Musiklizenz prüfen.', { reason: 'music_review' });
const contracts = () => admin.firestore().collection('musicLicenseSettings').doc('contract');
const sales = (month) => admin.firestore().collection('musicLicenseReports').doc(month).collection('sales');
const isDay = negotiatedTariffs_1.isLicenseDate;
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
const isMusicLicenseSchema = (schema) => schema === 'gema-single-v1' || schema === 'society-download-v1';
exports.isMusicLicenseSchema = isMusicLicenseSchema;
const needsMusicTariff = (kind) => kind === 'gemaFull' || kind === 'gemaPartial' || kind === 'collective';
exports.needsMusicTariff = needsMusicTariff;
function directSaleTerritories(rights) {
    var _a;
    if (((rights === null || rights === void 0 ? void 0 : rights.kind) === 'direct' || (rights === null || rights === void 0 ? void 0 : rights.kind) === 'noMusic') && rights.societyRegistered === false && ((_a = rights.territories) === null || _a === void 0 ? void 0 : _a.length) &&
        !rights.territories.includes('WORLD'))
        return rights.territories;
    return undefined;
}
function checkDirectSaleCountry(territories, country) {
    if (territories && (typeof country !== 'string' || !territories.includes(country)))
        throw review();
}
const isGemaReservation = (t) => (t === null || t === void 0 ? void 0 : t.schema) === 'gema-single-v1' || !!(t === null || t === void 0 ? void 0 : t.legacyGermany);
exports.isGemaReservation = isGemaReservation;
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
    var _a, _b;
    const rights = offer.musicRights;
    if (!rights)
        return offer.mediaType === 'image' && !!admin.app().options.storageBucket && (0, verifiedStillImage_1.isVerifiedStillImage)(offer, generation);
    return (rights.kind === 'noMusic' && (!((_a = rights.territories) === null || _a === void 0 ? void 0 : _a.length) || rights.territories.includes('WORLD')) ||
        rights.kind === 'direct' && ((_b = rights.territories) === null || _b === void 0 ? void 0 : _b.includes('WORLD')) === true)
        && await currentMusicSource(offer, generation);
}
async function publicMusicOffer(tx, offer, bundle = false) {
    var _a, _b, _c;
    if (((_a = offer.musicRights) === null || _a === void 0 ? void 0 : _a.societyRegistered) === false && await permitsMusicSample(offer))
        return { musicTdmReserved: false, licensedDownload: false };
    if (directSaleTerritories(offer.musicRights)) {
        return !bundle && offer.saleRights && offer.cents > 0 && await currentMusicSource(offer) ? { musicTdmReserved: false, licensedDownload: true } : null;
    }
    if (!(0, exports.needsMusicTariff)((_b = offer.musicRights) === null || _b === void 0 ? void 0 : _b.kind))
        return null;
    // Only test whether an offer can be advertised as available. Checkout freezes the actual seller / tax account.
    try {
        const profile = await tx.get(offer.avatar.ref.firestore.collection('users').doc(offer.sellerId));
        const license = await quoteMusicLicense(tx, [offer], { buyerId: null, method: 'stripe', currency: offer.currency,
            grossCents: offer.cents, bundle, sellerAccount: profile.get('stripeConnectAccountId'), sellerProfile: profile.data() });
        return { musicTdmReserved: (0, exports.isGemaReservation)(license), licensedDownload: !!license };
    }
    catch (error) {
        if (((_c = error.details) === null || _c === void 0 ? void 0 : _c.reason) === 'music_license')
            return null;
        throw error;
    }
}
async function quoteMusicLicense(tx, offers, context) {
    var _a, _b, _c, _d, _e, _f, _g;
    if (!offers.length)
        throw denied('Angaben zum Inhalt fehlen.');
    let music;
    for (const offer of offers) {
        const r = offer.musicRights;
        if ((r === null || r === void 0 ? void 0 : r.societyRegistered) === false && await permitsMusicSample(offer, context.generation))
            continue;
        if (!r || r.kind === 'unknown')
            throw denied('Der Anbieter muss die Rechte dieser Datei angeben.');
        if (!await currentMusicSource(offer, context.generation))
            throw denied('Die Erklärung muss zur aktuellen Originaldatei gehören.');
        if (directSaleTerritories(r) && offer.saleRights && offers.length === 1 && !context.bundle && context.method === 'stripe' && context.grossCents > 0)
            continue;
        if (!(0, exports.needsMusicTariff)(r.kind) || !offer.saleRights)
            throw denied('Für diese Rechteerklärung ist der Download nicht freigegeben.');
        music = offer;
    }
    if (!music)
        return null;
    if (context.bundle || offers.length !== 1)
        throw denied('Für Musikpakete ist noch kein Tarif eingerichtet.');
    if (context.method !== 'stripe' || context.currency !== 'eur' || !Number.isSafeInteger(context.grossCents) || context.grossCents <= 0)
        throw denied('Für diesen Titel ist eine Euro-Kartenzahlung mit Gebietsnachweis erforderlich.');
    const r = music.musicRights;
    const today = (0, negotiatedTariffs_1.licenseDay)(Date.now());
    const taxAccount = context.platformMerchant ? null : context.sellerAccount;
    if (!context.platformMerchant && (typeof taxAccount !== 'string' || !/^acct_[a-zA-Z0-9_]+$/.test(taxAccount)))
        throw denied('Für die Steuerberechnung fehlt das bestätigte Verkäuferkonto.');
    const common = { avatarId: music.avatarId, documentId: music.documentId, mediaType: music.mediaType, sellerId: music.sellerId, mediaName: music.mediaName,
        sourceVersion: r.sourceVersion, declarationId: r.receiptId, workReference: (_a = r.workReference) !== null && _a !== void 0 ? _a : '', societies: (_b = r.societies) !== null && _b !== void 0 ? _b : ['GEMA'],
        durationMs: (_c = r.durationMs) !== null && _c !== void 0 ? _c : 0, grossCents: context.grossCents, taxAccount: taxAccount !== null && taxAccount !== void 0 ? taxAccount : null };
    const required = r.kind === 'gemaFull' ? ['GEMA'] : [...new Set((_d = r.societies) !== null && _d !== void 0 ? _d : ['GEMA'])].sort();
    if (!required.length || r.kind === 'gemaPartial' && required.length === 1)
        throw denied('Für die übrigen Werkrechte fehlt die Zuordnung.');
    let countries = await (0, negotiatedTariffs_1.negotiatedCountries)(tx, required, negotiatedTariffs_1.downloadUsage[music.mediaType], (_e = r.territories) !== null && _e !== void 0 ? _e : [], today);
    if (Object.keys(countries).length) {
        const profile = (_f = context.sellerProfile) !== null && _f !== void 0 ? _f : (await tx.get(admin.firestore().collection('users').doc(music.sellerId))).data();
        if (!(0, sellerFees_1.hasNegotiatedFeeConsent)(profile))
            countries = {};
    }
    let legacy;
    if (r.kind === 'gemaFull' && !countries.DE && ((_g = r.territories) === null || _g === void 0 ? void 0 : _g.some(t => t === 'WORLD' || t === 'DE')) && r.workCount === 1 &&
        r.workReference && r.durationMs && r.durationMs <= trackDuration_1.maxSingleMs &&
        (music.mediaType === 'audio' && r.usage === 'musicTrack' || music.mediaType === 'video' && r.usage === 'musicVideo')) {
        const config = await tx.get(contracts());
        if (config.get('terms.active') === true && validId(config.get('revision'))) {
            const terms = validatedMusicContract(config.get('terms'));
            if (terms.active && terms.validFrom <= today && today <= terms.validUntil)
                legacy = { ...common, schema: 'gema-single-v1', tariff: 'VR-OD7',
                    contractRevision: config.get('revision'), contractReference: terms.contractReference, territory: 'DE',
                    validFrom: terms.validFrom, validUntil: terms.validUntil, rateBps: singleRateBps, minimumMicros: singleMinimumMicros,
                    taxCode: music.mediaType === 'audio' ? terms.audioTaxCode : terms.musicVideoTaxCode };
        }
    }
    const eligible = Object.keys(countries).sort();
    if (!eligible.length) {
        if (legacy)
            return legacy;
        throw denied('Für diese Downloadart und die angegebenen Gesellschaften ist im Lizenzgebiet kein vollständiger Tarif aktiv.');
    }
    const first = countries[eligible[0]][0].terms;
    if (legacy && legacy.taxCode !== first.taxCode)
        throw denied('Die hinterlegten Produktsteuercodes für denselben Download widersprechen sich.');
    const revisions = eligible.flatMap(c => countries[c].map(v => [c, v.revision]));
    if (legacy)
        revisions.push(['DE', legacy.contractRevision]);
    const contractRevision = (0, node_crypto_1.createHash)('sha256').update(JSON.stringify(revisions)).digest('hex');
    const windows = Object.values(countries).map(rates => ({
        from: rates.map(r => r.terms.validFrom).sort()[rates.length - 1], until: rates.map(r => r.terms.validUntil).sort()[0]
    }));
    if (legacy)
        windows.push({ from: legacy.validFrom, until: legacy.validUntil });
    return { ...common, schema: 'society-download-v1', tariff: 'negotiated', contractRevision, contractReference: first.contractReference,
        territory: eligible.length === 1 && !legacy ? eligible[0] : 'MULTI', validFrom: windows.map(w => w.from).sort()[0],
        validUntil: windows.map(w => w.until).sort()[windows.length - 1], rateBps: 0, minimumMicros: 0,
        taxCode: first.taxCode, countryRates: countries, ...(legacy && { legacyGermany: legacy }) };
}
// Work from the immutable quote captured when the buyer entered checkout.
function musicTermsForCountry(t, country, paidAt) {
    var _a;
    if (typeof country !== 'string' || !Number.isSafeInteger(paidAt) || paidAt <= 0 || !(0, exports.isMusicLicenseSchema)(t.schema))
        throw review();
    const day = (0, negotiatedTariffs_1.licenseDay)(paidAt);
    if (t.schema === 'society-download-v1' && t.countryRates) {
        const rates = t.countryRates[country];
        if ((!Array.isArray(rates) || !rates.length) && country === 'DE' && t.legacyGermany)
            return musicTermsForCountry(t.legacyGermany, country, paidAt);
        if (!Array.isArray(rates) || !rates.length || rates.some(r => r.terms.country !== country || day < r.terms.validFrom || day > r.terms.validUntil))
            throw review();
        const { countryRates, legacyGermany, ...common } = t;
        return { ...common, territory: country, contractReference: rates.map(r => r.terms.contractReference).join(' / '),
            taxCode: rates[0].terms.taxCode, validFrom: rates.map(r => r.terms.validFrom).sort()[rates.length - 1],
            validUntil: rates.map(r => r.terms.validUntil).sort()[0], rates };
    }
    if (country !== t.territory || day < t.validFrom || day > t.validUntil || t.schema === 'society-download-v1' && !((_a = t.rates) === null || _a === void 0 ? void 0 : _a.length))
        throw review();
    return t;
}
function maxMusicRoyaltyMicros(t, gross) {
    const maximum = (rates) => (0, negotiatedTariffs_1.tariffAmounts)(rates, gross, 0).reduce((s, v) => s + v.royaltyMicros, 0);
    const value = t.countryRates ? Math.max(0, ...Object.values(t.countryRates).map(maximum), t.legacyGermany ? maxMusicRoyaltyMicros(t.legacyGermany, gross) : 0) :
        t.rates ? maximum(t.rates) : Math.max(t.minimumMicros, gross * t.rateBps);
    if (!Number.isSafeInteger(value))
        throw review();
    return value;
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
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
    t = musicTermsForCountry(t, (_b = (_a = session.customer_details) === null || _a === void 0 ? void 0 : _a.address) === null || _b === void 0 ? void 0 : _b.country, paidAt !== null && paidAt !== void 0 ? paidAt : 0);
    const liability = (_c = session.automatic_tax) === null || _c === void 0 ? void 0 : _c.liability;
    const liableAccount = typeof (liability === null || liability === void 0 ? void 0 : liability.account) === 'string' ? liability.account : (_d = liability === null || liability === void 0 ? void 0 : liability.account) === null || _d === void 0 ? void 0 : _d.id;
    if (!(0, exports.isMusicLicenseSchema)(t.schema) || typeof paidAt !== 'number' || !Number.isSafeInteger(paidAt) || paidAt <= 0 ||
        (0, negotiatedTariffs_1.licenseDay)(paidAt) < t.validFrom || (0, negotiatedTariffs_1.licenseDay)(paidAt) > t.validUntil ||
        session.payment_status !== 'paid' || session.status !== 'complete' || session.currency !== 'eur' || gross !== t.grossCents ||
        !Number.isSafeInteger(gross) || gross <= 0 || ((_f = (_e = session.customer_details) === null || _e === void 0 ? void 0 : _e.address) === null || _f === void 0 ? void 0 : _f.country) !== t.territory ||
        ((_g = session.automatic_tax) === null || _g === void 0 ? void 0 : _g.enabled) !== true || session.automatic_tax.status !== 'complete' ||
        (account ? t.taxAccount !== account || (liability === null || liability === void 0 ? void 0 : liability.type) !== 'self' : t.taxAccount ? (liability === null || liability === void 0 ? void 0 : liability.type) !== 'account' || liableAccount !== t.taxAccount : (liability === null || liability === void 0 ? void 0 : liability.type) !== 'self') ||
        typeof tax !== 'number' || !Number.isSafeInteger(tax) || tax < 0 || tax > gross ||
        ((_h = session.total_details) === null || _h === void 0 ? void 0 : _h.amount_discount) !== 0 || ((_k = (_j = session.total_details) === null || _j === void 0 ? void 0 : _j.amount_shipping) !== null && _k !== void 0 ? _k : 0) !== 0)
        throw review();
    const quote = musicQuoteFromTaxAmounts(t, gross, tax, session.id, paidAt);
    return account ? roundMusicSale(quote) : allocateMusicReserve(quote, 0);
}
function musicQuoteFromTaxAmounts(t, gross, tax, sessionId, paidAt) {
    var _a;
    if (!(0, exports.isMusicLicenseSchema)(t.schema) || t.schema === 'society-download-v1' && (!((_a = t.rates) === null || _a === void 0 ? void 0 : _a.length) || t.countryRates) ||
        !Number.isSafeInteger(paidAt) || paidAt <= 0 || (0, negotiatedTariffs_1.licenseDay)(paidAt) < t.validFrom ||
        (0, negotiatedTariffs_1.licenseDay)(paidAt) > t.validUntil || gross !== t.grossCents || !Number.isSafeInteger(gross) || gross <= 0 ||
        !Number.isSafeInteger(tax) || tax < 0 || tax > gross)
        throw review();
    const netBasisCents = gross - tax;
    const allocations = t.rates ? (0, negotiatedTariffs_1.tariffAmounts)(t.rates, gross, tax) : undefined;
    const royaltyMicros = allocations ? allocations.reduce((sum, row) => sum + row.royaltyMicros, 0) : Math.max(t.minimumMicros, netBasisCents * t.rateBps);
    if (!Number.isSafeInteger(royaltyMicros))
        throw review();
    return { ...t, paidAt, sessionId, taxCents: tax, netBasisCents, royaltyMicros, ...(allocations && { allocations }),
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
    const period = (0, negotiatedTariffs_1.licenseDay)(q.paidAt).slice(0, 7);
    tx.create(sales(period).doc(saleId), { ...q, saleId, kind: 'download_sale_reserve', period, currency: 'eur',
        ...(q.allocationPolicy && { licenseRoundingRevenueMicros: q.surplusMicros }) });
    if (!q.allocationPolicy)
        tx.update(admin.firestore().collection('users').doc(sellerId), { musicReserveSurplusMicros: q.surplusMicros });
}
function recordMusicDownload(tx, terms, saleId, attempt, bytes, issuedAt, confirmed) {
    var _a;
    const period = (0, negotiatedTariffs_1.licenseDay)(issuedAt).slice(0, 7);
    if (!validId(saleId) || !validId(attempt) || !Number.isSafeInteger(bytes) || bytes < 0)
        throw Error('Invalid music download receipt');
    const receipt = admin.firestore().collection('musicLicenseReports').doc(period).collection('downloads').doc(attempt);
    tx.set(receipt, {
        attempt, saleId, bytes, issuedAt, period, kind: confirmed ? 'completed_download' : 'download_issued',
        ...(confirmed && { completedAt: Date.now() }), territory: terms.territory, tariff: terms.tariff,
        contractRevision: terms.contractRevision, workReference: terms.workReference, societies: (_a = terms.societies) !== null && _a !== void 0 ? _a : ['GEMA'], mediaName: terms.mediaName, sellerId: terms.sellerId,
        ...(terms.rates && { tariffRevisions: terms.rates.map(r => ({ society: r.terms.society, revision: r.revision, usage: r.terms.usage })) }),
        avatarId: terms.avatarId, documentId: terms.documentId, sourceVersion: terms.sourceVersion, declarationId: terms.declarationId
    });
}
// Called only by the authenticated operator route. Historical versions and the accounting entries are private.
async function adminMusicLicensing(uid, input) {
    var _a, _b, _c, _d, _e;
    if ((input === null || input === void 0 ? void 0 : input.operation) === 'tariffSave' || (input === null || input === void 0 ? void 0 : input.operation) === 'tariffList')
        return (0, negotiatedTariffs_1.adminTariffs)(uid, input);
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
    if ((input === null || input === void 0 ? void 0 : input.operation) === 'societies') {
        const db = admin.firestore(), folders = ['audios', 'videos', 'images', 'documents'];
        const cursor = typeof input.after === 'string' ? /^avatars\/([^/]+)\/(audios|videos|images|documents)\/([^/]+)$/.exec(input.after) : null;
        if (input.after != null && !cursor)
            throw new https_1.HttpsError('invalid-argument', 'Ungültige Berichtsseite.');
        const rows = [];
        for (const folder of folders.slice(cursor ? folders.indexOf(cursor[2]) : 0)) {
            let q = db.collectionGroup(folder).where('musicRights.kind', 'in', ['gemaFull', 'gemaPartial', 'collective'])
                .orderBy(admin.firestore.FieldPath.documentId()).select('musicRights', 'originalFileName');
            if (cursor && folder === cursor[2])
                q = q.startAfter(db.doc(input.after));
            const page = await q.limit(101 - rows.length).get();
            for (const doc of page.docs) {
                if (((_a = doc.ref.parent.parent) === null || _a === void 0 ? void 0 : _a.parent.path) !== 'avatars')
                    continue;
                if (rows.length === 100)
                    return { rows, next: rows[99].mediaPath };
                const rights = doc.get('musicRights');
                rows.push({ mediaPath: doc.ref.path, mediaName: doc.get('originalFileName') || doc.id, sellerId: rights.uid,
                    societies: (_b = rights.societies) !== null && _b !== void 0 ? _b : ['GEMA'], workReference: (_c = rights.workReference) !== null && _c !== void 0 ? _c : '', evidenceReference: (_d = rights.evidenceReference) !== null && _d !== void 0 ? _d : '', territories: rights.territories });
            }
        }
        return { rows, next: null };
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
                totals[key] += (_e = row[key]) !== null && _e !== void 0 ? _e : 0;
                if (!Number.isSafeInteger(totals[key]))
                    throw Error('Invalid music report amount');
            }
        return { month: input.month, rows, totals, next };
    }
    throw new https_1.HttpsError('invalid-argument', 'Unbekannte Lizenzaktion oder ungültiger Berichtszeitraum.');
}
//# sourceMappingURL=mediaMusicLicense.js.map