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
exports.manageLegalDeclarations = exports.submitLegalDeclaration = void 0;
exports.declarationInput = declarationInput;
exports.declarationReceipt = declarationReceipt;
const admin = __importStar(require("firebase-admin"));
const node_crypto_1 = require("node:crypto");
const https_1 = require("firebase-functions/v2/https");
const campaignCatalog_1 = require("./campaignCatalog");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const invalid = () => new https_1.HttpsError('invalid-argument', 'invalid-declaration');
function field(value, max, required = false) {
    if (value == null && !required)
        return '';
    if (typeof value !== 'string')
        throw invalid();
    const s = value.trim();
    if (s.length > max || (required && !s) || /[\u0000-\u001f\u007f]/u.test(s))
        throw invalid();
    return s;
}
function declarationInput(data) {
    const { kind } = data;
    if (kind !== 'cancellation' && kind !== 'withdrawal' || !uuid.test(String(data.id)))
        throw invalid();
    const name = field(data.name, 150, true), email = field(data.email, 254).toLowerCase();
    if (data.receiptChannel !== 'browser-file' || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
        throw invalid();
    const contract = field(data.contract, 300, true);
    const requestedDate = kind === 'cancellation' ? field(data.requestedDate, 10) : '';
    if (requestedDate && (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ||
        !Number.isFinite(Date.parse(requestedDate)) || new Date(requestedDate).toISOString().slice(0, 10) !== requestedDate))
        throw invalid();
    const reason = kind === 'cancellation' ? field(data.reason, 500) : '';
    const extraordinary = kind === 'cancellation' && data.extraordinary === true;
    return { kind, name, email, contract, requestedDate, extraordinary, reason, receiptChannel: 'browser-file' };
}
const catalogs = require('./contract-labels.json');
function receiptLanguage(locale) {
    return typeof locale === 'string' && Object.prototype.hasOwnProperty.call(catalogs, locale) ? locale : 'de';
}
function declarationReceipt(id, data, at, locale) {
    const language = receiptLanguage(locale);
    const t = catalogs[language];
    const date = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'long', timeZone: 'Europe/Berlin' }).format(at);
    const withdrawal = data.kind === 'withdrawal';
    return [
        'hauau · ' + t.receipt, t.case + ' ' + id, t.received + ' ' + date,
        '', withdrawal ? t.withdrawText : data.extraordinary ? t.extraordinaryText : t.standardText,
        t.reference + ': ' + data.contract, t.person + ': ' + data.name,
        ...(data.email ? [t.contactEmail + ': ' + data.email] : []),
        t.viaBrowser,
        ...(!withdrawal ? [t.requested + ': ' + (data.requestedDate || t.soonest),
            ...(data.reason ? [t.grounds + ': ' + data.reason] : [])] : []),
        '', t.keep, t.contact + ': support@hauau.de',
    ].join('\n');
}
// Submission is open without login. An unverified declaration must not itself
// cancel someone else's payments or reveal whether an order/account exists.
exports.submitLegalDeclaration = (0, https_1.onCall)({ region: 'us-central1' }, async (req) => {
    const data = declarationInput(req.data || {}), id = req.data.id;
    const db = admin.firestore(), ref = db.collection('legalDeclarations').doc(id);
    const now = Date.now(), bucket = Math.floor(now / 3600000);
    const key = (0, node_crypto_1.createHash)('sha256').update(req.rawRequest.ip || 'unknown').digest('hex');
    const rate = db.collection('legalDeclarationLimits').doc(key);
    return db.runTransaction(async (tx) => {
        var _a;
        const [prior, visits] = await tx.getAll(ref, rate);
        if (prior.exists) {
            if (Object.entries(data).some(([k, v]) => prior.get(k) !== v))
                throw invalid();
            const at = prior.get('receivedAt').toMillis();
            return { id, receivedAt: at, text: (_a = prior.get('receipt')) !== null && _a !== void 0 ? _a : declarationReceipt(id, data, at, prior.get('language')) };
        }
        const count = visits.get('bucket') === bucket ? Number(visits.get('count') || 0) : 0;
        if (count >= 60)
            throw new https_1.HttpsError('resource-exhausted', 'declaration-rate-limit');
        const language = receiptLanguage(req.data.lang);
        const receipt = declarationReceipt(id, data, now, language);
        tx.create(ref, { ...data, language, receipt, receivedAt: admin.firestore.Timestamp.fromMillis(now), handled: false });
        tx.set(rate, { bucket, count: count + 1, expiresAt: admin.firestore.Timestamp.fromMillis((bucket + 2) * 3600000) });
        return { id, receivedAt: now, text: receipt };
    });
});
exports.manageLegalDeclarations = (0, https_1.onCall)({ region: 'us-central1' }, async (req) => {
    var _a, _b, _c;
    if (!((_a = req.auth) === null || _a === void 0 ? void 0 : _a.uid) || await (0, campaignCatalog_1.campaignRole)(req.auth.uid) !== 'principal')
        throw new https_1.HttpsError('permission-denied', 'principal-required');
    const declarations = admin.firestore().collection('legalDeclarations');
    if (((_b = req.data) === null || _b === void 0 ? void 0 : _b.action) === 'handled' && uuid.test(String(req.data.id))) {
        const ref = declarations.doc(req.data.id);
        await declarations.firestore.runTransaction(async (tx) => {
            if (await (0, campaignCatalog_1.campaignRole)(req.auth.uid, tx) !== 'principal')
                throw new https_1.HttpsError('permission-denied', 'principal-required');
            const prior = await tx.get(ref);
            if (!prior.exists)
                throw invalid();
            if (!prior.get('handled'))
                tx.update(ref, { handled: true, handledAt: admin.firestore.FieldValue.serverTimestamp(), handledBy: req.auth.uid });
        });
        return { ok: true };
    }
    if (((_c = req.data) === null || _c === void 0 ? void 0 : _c.action) !== 'list')
        throw invalid();
    let query = declarations.orderBy('receivedAt', 'desc').orderBy(admin.firestore.FieldPath.documentId(), 'desc').limit(31);
    if (req.data.after) {
        if (!uuid.test(String(req.data.after)))
            throw invalid();
        const after = await declarations.doc(req.data.after).get();
        if (!after.exists)
            throw invalid();
        query = query.startAfter(after);
    }
    const docs = (await query.get()).docs;
    const language = receiptLanguage(req.data.lang);
    return { items: docs.slice(0, 30).map(d => ({
            id: d.id, handled: d.get('handled') === true,
            text: d.get('language') === language && d.get('receipt') ? d.get('receipt') :
                declarationReceipt(d.id, d.data(), d.get('receivedAt').toMillis(), language),
        })), more: docs.length > 30 };
});
//# sourceMappingURL=legalDeclarations.js.map