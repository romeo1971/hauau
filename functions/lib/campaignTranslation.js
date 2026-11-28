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
exports.isLandingLocale = void 0;
exports.translateLanding = translateLanding;
const node_crypto_1 = require("node:crypto");
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const config_1 = require("./config");
// Language codes match lib/main.dart. The provider aliases follow the existing
// translation catalogue tooling, including separate Chinese scripts.
const landingLocales = new Set('en de es fr it pt ro ru sv pl cs da fi nl no hu el he ar fa hi bn id ms ta te th tr uk vi ja ko pa mr tl zh-Hans zh-Hant'.split(' '));
const isLandingLocale = (language) => typeof language === 'string' && landingLocales.has(language);
exports.isLandingLocale = isLandingLocale;
const targets = { 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW', he: 'iw' };
async function translateLanding(scope, language, input, allowed) {
    if (!(0, exports.isLandingLocale)(language) || !Array.isArray(input) || input.length > 43 ||
        input.some(s => typeof s !== 'string' || !s.trim() || s.length > 20000))
        throw new https_1.HttpsError('invalid-argument', 'Invalid landing text.');
    const texts = [...new Set(input)];
    if (allowed && texts.some(s => !allowed.has(s)))
        throw new https_1.HttpsError('failed-precondition', 'The landing page has changed.');
    if (!texts.length)
        return { translations: [] };
    const db = scope.firestore, refs = texts.map(text => scope.collection('landingTranslations').doc(language + '-' + (0, node_crypto_1.createHash)('sha256').update(text).digest('hex')));
    const claim = (0, node_crypto_1.randomUUID)();
    // Validate visibility and the approved source before every cache lookup.
    const cached = await db.runTransaction(async (tx) => {
        const docs = await tx.getAll(...refs);
        if (docs.some(d => !d.get('text') && d.get('until') > Date.now()))
            throw new https_1.HttpsError('aborted', 'Translation in progress.');
        for (const doc of docs)
            if (!doc.get('text'))
                tx.set(doc.ref, { claim, until: Date.now() + 55000 });
        return docs.map(d => d.get('text'));
    });
    const pending = texts.map((_, i) => i).filter(i => !cached[i]);
    if (pending.length) {
        try {
            const token = await admin.app().options.credential.getAccessToken();
            const url = 'https://translation.googleapis.com/v3/projects/' + (0, config_1.activeProjectId)() + '/locations/global:translateText';
            const batches = [];
            let batch = [], size = 0;
            for (const i of pending) {
                if (size + texts[i].length > 28000) {
                    batches.push(batch);
                    batch = [];
                    size = 0;
                }
                batch.push(i);
                size += texts[i].length;
            }
            if (batch.length)
                batches.push(batch);
            const timeout = AbortSignal.timeout(35000);
            await Promise.all(batches.map(async (indices) => {
                var _a, _b;
                const response = await fetch(url, { method: 'POST', signal: timeout, headers: { Authorization: 'Bearer ' + token.access_token, 'Content-Type': 'application/json' },
                    body: JSON.stringify({ contents: indices.map(i => texts[i]), targetLanguageCode: targets[language] || language, mimeType: 'text/plain' }) });
                if (!response.ok)
                    throw Error('Translation unavailable');
                const data = await response.json();
                if (((_a = data.translations) === null || _a === void 0 ? void 0 : _a.length) !== indices.length)
                    throw Error('Incomplete translation');
                for (const [n, i] of indices.entries()) {
                    const value = (_b = data.translations[n]) === null || _b === void 0 ? void 0 : _b.translatedText;
                    if (typeof value !== 'string' || !value.trim())
                        throw Error('Missing translation');
                    cached[i] = value;
                }
            }));
        }
        finally {
            await db.runTransaction(async (tx) => {
                const docs = await tx.getAll(...pending.map(i => refs[i]));
                docs.forEach((doc, n) => {
                    if (doc.get('claim') !== claim)
                        return;
                    const value = cached[pending[n]];
                    if (value)
                        tx.set(doc.ref, { text: value });
                    else
                        tx.delete(doc.ref);
                });
            });
        }
    }
    const translated = new Map(texts.map((text, i) => [text, cached[i]]));
    return { translations: input.map(text => translated.get(text)) };
}
//# sourceMappingURL=campaignTranslation.js.map