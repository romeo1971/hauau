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
exports.isLicenseDate = exports.licenseDay = exports.downloadUsage = void 0;
exports.adminTariffs = adminTariffs;
exports.negotiatedCountries = negotiatedCountries;
exports.tariffAmounts = tariffAmounts;
const admin = __importStar(require("firebase-admin"));
const node_crypto_1 = require("node:crypto");
const https_1 = require("firebase-functions/v1/https");
const musicRightsDeclaration_1 = require("./musicRightsDeclaration");
const mediaPricing_1 = require("./mediaPricing");
exports.downloadUsage = { audio: 'audioDownload', video: 'videoDownload', image: 'imageDownload', document: 'documentDownload' };
const db = () => admin.firestore();
const entries = () => db().collection('musicLicenseSettings').doc('tariffs').collection('countries');
const dayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });
const licenseDay = (time) => dayFormat.format(time);
exports.licenseDay = licenseDay;
const isLicenseDate = (s) => {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s))
        return false;
    const t = new Date(s + 'T00:00:00Z');
    return Number.isFinite(t.getTime()) && t.toISOString().slice(0, 10) === s;
};
exports.isLicenseDate = isLicenseDate;
const scopeKey = (society, usage) => (0, node_crypto_1.createHash)('sha256').update(JSON.stringify([society, usage])).digest('hex');
const fail = (msg) => new https_1.HttpsError('invalid-argument', msg);
const validKey = (s) => typeof s === 'string' && /^[a-f0-9]{64}_[A-Z]{2}$/.test(s);
function validated(raw) {
    if (!raw || typeof raw.society !== 'string' || !raw.society.trim() || raw.society.length > 120 || /[,;\x00-\x1f\x7f]/.test(raw.society) ||
        !Object.values(exports.downloadUsage).includes(raw.usage) || !musicRightsDeclaration_1.territoryCodes.has(raw.country) || typeof raw.active !== 'boolean' ||
        !(0, exports.isLicenseDate)(raw.validFrom) || !(0, exports.isLicenseDate)(raw.validUntil) || raw.validFrom > raw.validUntil ||
        typeof raw.contractReference !== 'string' || !raw.contractReference.trim() || raw.contractReference.length > 300 ||
        !/^txcd_\d{8}$/.test(raw.taxCode) || !['gross', 'net'].includes(raw.basis) ||
        ![raw.minimumMicros, raw.fixedMicros, raw.rateBps].every(n => Number.isSafeInteger(n) && n >= 0) ||
        raw.rateBps > 10000 || !Number.isSafeInteger(raw.minimumMicros + raw.fixedMicros))
        throw fail('Gesellschaft, Downloadart, Land und vollständige gültige Vertragskonditionen angeben.');
    return { society: raw.society.trim().normalize('NFC').replace(/\s+/g, ' ').toUpperCase(), usage: raw.usage, country: raw.country,
        active: raw.active, contractReference: raw.contractReference.trim(), validFrom: raw.validFrom, validUntil: raw.validUntil,
        taxCode: raw.taxCode, basis: raw.basis, rateBps: raw.rateBps, minimumMicros: raw.minimumMicros, fixedMicros: raw.fixedMicros };
}
async function adminTariffs(uid, input) {
    if (input.operation === 'tariffList') {
        if (input.after != null && !validKey(input.after))
            throw fail('Ungültige Tarifseite.');
        let q = entries().orderBy(admin.firestore.FieldPath.documentId());
        if (input.after)
            q = q.startAfter(input.after);
        const page = await q.limit(101).get(), rows = page.docs.slice(0, 100).map(d => ({ id: d.id, ...d.data() }));
        return { rows, next: page.size > 100 ? rows[99].id : null };
    }
    const terms = validated(input.terms), key = scopeKey(terms.society, terms.usage) + '_' + terms.country, ref = entries().doc(key);
    if (input.id != null && input.id !== key)
        throw fail('Gesellschaft, Downloadart und Land bilden den festen Schlüssel dieses Tarifs.');
    const rev = ref.collection('versions').doc();
    return (0, mediaPricing_1.runMediaTransaction)(db(), async (tx) => {
        var _a, _b;
        const current = await tx.get(ref);
        if (current.exists && JSON.stringify(validated(current.get('terms'))) === JSON.stringify(terms))
            return { id: key, ...current.data() };
        if (((_a = input.revision) !== null && _a !== void 0 ? _a : null) !== ((_b = current.get('revision')) !== null && _b !== void 0 ? _b : null))
            throw new https_1.HttpsError('aborted', 'Der Tarif wurde zwischenzeitlich geändert. Bitte neu laden.');
        // Stripe uses one product tax classification for the item before learning the customer's billing country.
        const usageRef = db().collection('musicLicenseSettings').doc('tariffs').collection('downloadUsages').doc(terms.usage);
        if (terms.active) {
            await tx.get(usageRef);
            const others = await tx.get(entries().where('terms.usage', '==', terms.usage).select('terms'));
            if (others.docs.some(d => {
                const t = d.get('terms');
                return d.id !== key && t.active && t.taxCode !== terms.taxCode && terms.validFrom <= t.validUntil && t.validFrom <= terms.validUntil;
            }))
                throw fail('Für dieselbe Downloadart muss der Stripe-Produktsteuercode im gemeinsamen Gültigkeitszeitraum übereinstimmen.');
            // Keep the set check serialized, including concurrent additions and future-dated changes.
            tx.set(usageRef, { taxCode: terms.taxCode, revision: rev.id });
        }
        const record = { terms, revision: rev.id, updatedBy: uid, updatedAt: Date.now() };
        tx.create(rev, record);
        tx.set(ref, record);
        return { id: key, ...record };
    });
}
// A country is available only if every required society covers this download there.
async function negotiatedCountries(tx, societies, usage, territories, day) {
    var _a;
    var _b;
    const countries = {};
    const prefixes = societies.map(society => scopeKey(society, usage) + '_');
    // Named territories have deterministic references. Only a worldwide declaration needs a range query.
    const pages = territories.includes('WORLD')
        ? await Promise.all(prefixes.map(async (prefix) => (await tx.get(entries().orderBy(admin.firestore.FieldPath.documentId())
            .startAt(prefix + 'AA').endAt(prefix + 'ZZ'))).docs))
        : await Promise.all(prefixes.map(prefix => territories.length ? tx.getAll(...territories.map(c => entries().doc(prefix + c))) : Promise.resolve([])));
    for (const page of pages)
        for (const doc of page) {
            if (!doc.exists)
                continue;
            const terms = doc.get('terms');
            if (terms.active && terms.validFrom <= day && day <= terms.validUntil && (territories.includes('WORLD') || territories.includes(terms.country))) {
                ((_a = countries[_b = terms.country]) !== null && _a !== void 0 ? _a : (countries[_b] = [])).push({ revision: doc.get('revision'), terms });
            }
        }
    for (const [country, rates] of Object.entries(countries)) {
        if (rates.length !== societies.length || new Set(rates.map(r => r.terms.taxCode)).size !== 1)
            delete countries[country];
    }
    return countries;
}
function tariffAmounts(rates, gross, tax) {
    return rates.map(({ terms: t, revision }) => {
        const basisCents = t.basis === 'gross' ? gross : gross - tax;
        const royaltyMicros = t.fixedMicros + Math.max(t.minimumMicros, basisCents * t.rateBps);
        if (!Number.isSafeInteger(royaltyMicros) || royaltyMicros < 0)
            throw Error('Invalid license amount');
        return { society: t.society, contractReference: t.contractReference, revision, usage: t.usage, country: t.country,
            basis: t.basis, basisCents, rateBps: t.rateBps, minimumMicros: t.minimumMicros, fixedMicros: t.fixedMicros, royaltyMicros };
    });
}
//# sourceMappingURL=negotiatedTariffs.js.map